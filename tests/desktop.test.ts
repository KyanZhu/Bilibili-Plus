import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdtemp, readFile, writeFile, mkdir, rm, readdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { execFileSync } from 'node:child_process'
import { Store } from '../src/store'
import { convert, scan } from '../src/cache'
import { Api, parseCookie, mediaURL } from '../src/api'
import { Queue, destinations, type Spec } from '../src/queue'
import { defaults, localDay } from '../src/types'
import { appendSummary, complete, download, matchCache, type Download } from '../src/download'
const id = 'BV1xx411c7mD'
const date = localDay()
const cfg = defaults('root', 'out', 'downloads')
const bin = resolve('resources/bin')
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'bplus-unit-'))
  const db = new Store(':memory:')
  t.after(async () => {
    db.sql.close()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  return { root, db }
}
const nop = () => {}
function fake(tweak?: (data: Record<string, any>) => void) {
  const request = async (input: any, init?: RequestInit) => {
    const url = new URL(input),
      path = url.pathname
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('Cookie'), url.hostname === 'api.bilibili.com' ? 'SESSDATA=sample' : null)
    if (path === '/data') return Response.json({ body: [{ from: 0, to: 1.5, content: '测试内容' }] })
    if (path === '/audio') return new Response('audio')
    const pages = [
      { cid: 1, page: 1 },
      { cid: 2, page: 2 },
    ]
    const video = { bvid: id, title: '示例', created: Math.floor(Date.now() / 1000), pages }
    const data: Record<string, any> = {
      '/x/web-interface/nav': { wbi_img: { img_url: 'a.png', sub_url: 'b.png' }, isLogin: true },
      '/x/player/pagelist': pages,
      '/x/web-interface/view': video,
      '/x/space/wbi/arc/search': { list: { vlist: [video] }, page: { count: 1 } },
      '/x/player/wbi/v2': {
        subtitle: {
          subtitles:
            url.searchParams.get('cid') === '1'
              ? [{ lan: 'ai-zh', subtitle_url: '//i.bilibili.com/data' }]
              : [],
        },
      },
      '/x/player/playurl': {
        dash: {
          audio: [{ baseUrl: 'https://test.bilivideo.com/audio', mimeType: 'audio/mp4', bandwidth: 2 }],
        },
      },
    }
    tweak?.(data)
    return Response.json({ code: 0, data: data[path] })
  }
  return new Api('SESSDATA=sample', new AbortController().signal, 0, request)
}
function opts(root: string): Download {
  return {
    root,
    summary: join(root, date + '.txt'),
    clip: { bvid: id, title: '示例' },
    pref: { ...cfg.modes.sub, audio: true },
    prefix: false,
    dated: false,
  }
}
test('Cookie 格式与媒体地址限制', async () => {
  assert.equal(parseCookie('Cookie: SESSDATA=abc%2Fdef; foo=bar'), 'SESSDATA=abc%2Fdef; foo=bar')
  assert.equal(parseCookie('#HttpOnly_.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\tx'), 'SESSDATA=x')
  assert.throws(() => parseCookie('notbilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\tx'))
  assert.throws(() => mediaURL('https://bilibili.com.invalid/a'))
  assert.equal((await fake().nav()).isLogin, true)
})
test('迁移订阅和分组，去重并保留原始文件', async (t) => {
  const { root, db } = await fixture(t)
  const file = join(root, 'subscriptions.json')
  const raw = JSON.stringify([{ name: '测试', group: '记录', mid: 10 }])
  await writeFile(file, raw)
  await writeFile(join(root, 'subscription-groups.json'), '[{"name":"其他"}]')
  db.migrate(root)
  db.migrate(root)
  assert.equal(db.groups().length, 2)
  assert.equal(db.members().length, 1)
  db.remove('记录')
  assert.equal(db.members()[0].group, '')
  assert.equal(await readFile(file, 'utf8'), raw)
})
test('每日订阅、分组、UP 主和普通批量保持不同输出结构', () => {
  const s: Spec = { kind: 'sub', date, input: 'x', config: cfg }
  const day = join(cfg.downloads, '每日订阅', date)
  assert.deepEqual(destinations(s, '甲'), { root: join(day, '甲'), summary: join(day, date + '.txt') })
  assert.equal(destinations({ ...s, group: '组' }, '甲').summary, join(day, date + '-组.txt'))
  assert.equal(destinations({ ...s, kind: 'up' }, '甲').root, join(cfg.downloads, '甲'))
  assert.equal(destinations({ ...s, kind: 'video' }).root, join(cfg.downloads, date))
})
test('分 P 音频回退、字幕落盘、增量校验和跨组汇总', async (t) => {
  const { root, db } = await fixture(t)
  const o = opts(root)
  const result = await download(fake(), o, db, nop)
  assert.match(result.message, /1 条字幕 · 1 个音频/)
  const dir = join(root, id)
  assert.equal(await readFile(join(dir, 'audio', 'p02-audio.m4a'), 'utf8'), 'audio')
  const ass = join(dir, 'subtitles', 'p01-ai-zh.ass')
  assert.match(await readFile(ass, 'utf8'), /Dialogue: .*测试内容/)
  assert.ok(await complete(o, dir, db))
  assert.ok((await download(fake(), o, db, nop)).skipped)
  const grouped = { ...o, summary: join(root, 'group.txt') }
  assert.ok((await download(fake(), grouped, db, nop)).skipped)
  assert.match(await readFile(grouped.summary, 'utf8'), /测试内容/)
  await appendSummary(o.summary, 'BV2xx411c7mD', '另一个', ['第二条'])
  const merged = await readFile(o.summary, 'utf8')
  assert.equal(merged.match(/ID: /g)?.length, 2)
  await writeFile(ass, 'broken')
  assert.ok(!(await complete(o, dir, db)))
  await rm(ass)
  assert.ok(!(await complete(o, dir, db)))
  assert.equal((await download(fake(), o, db, nop)).skipped, false)
})
test('需要登录时不能误判为没有字幕，不能触发音频回退', async (t) => {
  const { root, db } = await fixture(t)
  const api = fake((data) => (data['/x/player/wbi/v2'] = { need_login_subtitle: true }))
  await assert.rejects(download(api, opts(root), db, nop), /需要登录/)
  assert.deepEqual(await readdir(join(root, id)), [])
})
test('仅外语字幕时不触发无字幕音频回退', async (t) => {
  const { root, db } = await fixture(t)
  const api = fake(
    (d) =>
      (d['/x/player/wbi/v2'] = {
        subtitle: { subtitles: [{ lan: 'en', subtitle_url: '//i.bilibili.com/data' }] },
      }),
  )
  const result = await download(api, opts(root), db, nop)
  assert.match(result.message, /没有中文字幕/)
  assert.ok(!result.message.includes('音频'))
})
test('缓存转换严格匹配分 P，输出同名字幕', async (t) => {
  const { root, db } = await fixture(t)
  const cache = {
    folder: 'test',
    title: '示例',
    bvid: id,
    cid: '1',
    p: 1,
    size: 1,
    file: '示例.mp4',
    exists: false,
  }
  assert.throws(() => matchCache([{ cid: 2, page: 1 }], cache))
  await download(fake(), { ...opts(root), cache }, db, nop)
  assert.deepEqual((await readdir(root)).sort(), ['示例.ass', '示例.json', '示例.txt'])
})
test('队列中单项失败、取消与重试不会阻塞订阅', async (t) => {
  const { root, db } = await fixture(t)
  const config = defaults(root, root, root)
  config.delay = 0
  const q = new Queue(
    db,
    bin,
    () => '',
    nop,
    () => fake(),
  )
  const s: Spec = { date, kind: 'video', input: 'invalid', config }
  q.submit(s)
  q.submit({ ...s, kind: 'sub', member: { name: '例子', mid: '123', group: '' } })
  q.submit(s)
  q.cancel(q.jobs[0].id)
  const idle = async () => {
    for (let i = 0; i < 200 && q.busy; i++) await wait(10)
    assert.ok(!q.busy)
  }
  await idle()
  assert.deepEqual(
    q.jobs.map((j) => j.status),
    ['cancelled', 'done', 'failed'],
  )
  q.retry(q.jobs[2].id)
  await idle()
  assert.equal(q.jobs[0].status, 'failed')
  assert.match(await readFile(join(root, '每日订阅', date, date + '.txt'), 'utf8'), /测试内容/)
})
test('每日订阅按本地日期过滤两位 UP，二次更新只补新增视频', async (t) => {
  const { root, db } = await fixture(t)
  const config = defaults(root, root, root)
  config.delay = 0
  let round = 0
  const q = new Queue(
    db,
    bin,
    () => '',
    nop,
    () =>
      fake((data) => {
        const clips = [
          { bvid: id, title: '甲', created: Date.now() / 1000 },
          { bvid: 'BV2xx411c7mD', title: '乙', created: Date.now() / 1000 },
          { bvid: 'BV3xx411c7mD', title: '丙', created: Date.now() / 1000 },
        ]
        const first = round % 2 === 0
        const selected = first ? [clips[0]] : round >= 2 ? clips.slice(1) : [clips[1]]
        data['/x/space/wbi/arc/search'].list.vlist = [
          ...selected,
          { bvid: 'BV4xx411c7mD', created: 1, title: '旧视频' },
        ]
      }),
  )
  // 一位 UP 一次 API 实例，稳定模拟同一天第二次更新。
  const run = async () => {
    for (const name of ['甲', '乙']) {
      q.submit({
        date,
        kind: 'sub',
        input: name,
        config,
        member: { mid: name === '甲' ? '1' : '2', name, group: '' },
      })
      for (let i = 0; i < 200 && q.busy; i++) await wait(10)
      assert.ok(!q.busy)
      assert.notEqual(q.jobs[0].status, 'failed')
      round++
    }
    return readFile(join(root, '每日订阅', date, date + '.txt'), 'utf8')
  }
  const first = await run()
  assert.equal(first.match(/ID: /g)?.length, 2)
  const next = await run()
  assert.equal(next.match(/ID: /g)?.length, 3)
  assert.ok(next.startsWith(first))
  assert.ok(!next.includes('旧视频'))
})
test('自定义 13 至 15 日在边界内逐日归档、按分组汇总和去重，重试不受执行日期影响', async (t) => {
  const { root, db } = await fixture(t)
  const config = defaults(root, root, root)
  config.delay = 0
  config.dated = true
  config.modes.sub = { ...config.modes.sub, today: false, from: '2026-12-13', to: '2026-12-15' }
  const records = [16, 15, 14, 13, 12].map((day) => ({
    bvid: 'BV' + day + '12345678',
    title: '视频' + day,
    created:
      new Date(2026, 11, day, ...(day === 13 || day === 16 ? [0, 0, 0] : [23, 59, 59])).valueOf() / 1000,
  }))
  const q = new Queue(
    db,
    bin,
    () => '',
    nop,
    () =>
      fake((d) => {
        d['/x/space/wbi/arc/search'].list.vlist = records
      }),
  )
  const run = async () => {
    q.submit({
      kind: 'sub',
      date: '2026-12-18',
      input: '123',
      member: { name: '例子', mid: '123', group: '分组' },
      group: '分组',
      config,
    })
    for (let i = 0; i < 200 && q.busy; i++) await wait(10)
    assert.ok(!q.busy)
    return q.jobs[0]
  }
  const job = await run()
  assert.equal(job.status, 'done')
  assert.equal(job.period, '2026-12-13 至 2026-12-15')
  assert.equal(job.dir, join(root, '每日订阅'))
  assert.equal(job.detail.length, 3)
  assert.equal((await run()).status, 'skipped')
  const dates = ['2026-12-13', '2026-12-14', '2026-12-15']
  assert.deepEqual((await readdir(job.dir)).sort(), dates)
  for (const day of dates) {
    const text = await readFile(join(job.dir, day, day + '-分组.txt'), 'utf8')
    assert.equal(text.match(/^ID: .+$/gm)?.length, 1)
    assert.ok(text.includes('ID: BV' + day.slice(-2) + '12345678'))
    assert.deepEqual(await readdir(join(job.dir, day, '例子')), [day + '_视频' + day.slice(-2)])
  }
})
test('旧版 metadata 文件有效才可跳过，空目录会重新下载', async (t) => {
  const { root, db } = await fixture(t)
  const o = opts(root)
  const dir = join(root, id),
    base = join(dir, 'subtitles', 'p01-zh')
  await mkdir(join(dir, 'subtitles'), { recursive: true })
  assert.equal(await complete(o, dir, db), false)
  await writeFile(base + '.json', '{"body":[{"content":"测试"}]}')
  await writeFile(base + '.ass', '[Script Info]')
  await writeFile(base + '.txt', '测试')
  await writeFile(
    join(dir, 'metadata.json'),
    JSON.stringify({
      bvid: id,
      status: 'downloaded',
      pages: [{ page: 1, subtitleCount: 1 }],
      downloaded: [
        {
          page: 1,
          language: 'zh',
          jsonPath: base + '.json',
          assPath: base + '.ass',
          txtPath: base + '.txt',
        },
      ],
    }),
  )
  assert.equal(await complete(o, dir, db), true)
  await rm(base + '.txt')
  assert.equal(await complete(o, dir, db), false)
})
test('FFmpeg 实际去头、封装、完整解码、同名跳过和临时文件清理', async (t) => {
  const { root } = await fixture(t)
  const folder = join(root, 'cache'),
    out = join(root, 'out')
  await mkdir(folder)
  await writeFile(
    join(folder, 'videoInfo.json'),
    JSON.stringify({ title: '测试:示例', status: 'completed', bvid: id, p: 1, cid: 1 }),
  )
  for (const [name, source, codec] of [
    ['v', 'color=c=red:size=160x90:duration=1', 'libx264'],
    ['a', 'sine=frequency=450:duration=1', 'aac'],
  ]) {
    const target = join(folder, name + '.m4s')
    execFileSync(
      join(bin, 'ffmpeg.exe'),
      ['-v', 'error', '-f', 'lavfi', '-i', source, '-c', codec, '-f', 'mp4', target],
      { windowsHide: true },
    )
    await writeFile(target, Buffer.concat([Buffer.from('000000000'), await readFile(target)]))
  }
  const [row] = await scan(root, out)
  assert.equal(row.file, '测试 示例.mp4')
  const signal = new AbortController().signal
  assert.ok(await convert(row, out, bin, true, signal, nop))
  const target = join(out, row.file)
  const first = await stat(target)
  assert.ok(first.size > 1000)
  assert.equal((await scan(root, out))[0].exists, true)
  assert.equal(await convert(row, out, bin, false, signal, nop), false)
  assert.equal((await stat(target)).mtimeMs, first.mtimeMs)
  assert.equal((await readFile(join(folder, 'a.m4s'))).subarray(0, 9).toString(), '000000000')
  await writeFile(join(folder, 'a.m4s'), 'broken')
  await assert.rejects(convert({ ...row, file: 'new.mp4' }, out, bin, false, signal, nop), /无法识别/)
  assert.deepEqual(await readdir(out), [row.file])
})
