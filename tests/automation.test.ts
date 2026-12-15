import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, mkdir, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { Api } from '../src/api'
import { Store } from '../src/store'
import { Queue } from '../src/queue'
import { defaults, defaultPlan, localDay } from '../src/types'
import { tick, nextRun, summarySpec } from '../src/scheduler'
import { dailyFile, generateReport, normalizeProvider, reportFolder } from '../src/reports'
import { listLibrary } from '../src/library'

const target = { baseUrl: 'https://example.test/v1', model: 'test' }
const now = new Date(2026, 11, 15, 20, 20)
const date = localDay(now),
  group = '科技'
const plan = { enabled: true, time: '19:30', group, summarize: true }
const nop = () => {}
const source = '标题: 新发现\nID: BV1xx411c7mD\n字幕: 这是测试字幕。\n'
const answer = () => Response.json({ choices: [{ message: { content: '## 主题\n摘要结果' } }] })
const idle = async (q: Queue) => {
  for (let i = 0; i < 400 && q.busy; i++) await wait(10)
  assert.equal(q.busy, false)
}
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'bplus-test-'))
  const dbPath = join(root, 'local.sqlite')
  const store = new Store(dbPath)
  const config = defaults(root, root, root)
  config.delay = 0
  const o = { date, group, downloads: root, target }
  const file = dailyFile(root, date, group)
  const day = dirname(file)
  await mkdir(day, { recursive: true })
  t.after(async () => {
    store.sql.close()
    await rm(root, { force: true, recursive: true, maxRetries: 3 })
  })
  return { root, store, config, dbPath, file, o, day }
}
test('仅接受安全的接口地址，保留本机服务和完整端点', () => {
  assert.deepEqual(normalizeProvider({ ...target, baseUrl: target.baseUrl + '/chat/completions/' }), target)
  const local = 'http://127.0.0.1:8080/v1'
  assert.equal(normalizeProvider({ ...target, baseUrl: local }).baseUrl, local)
  for (const url of [
    'http://example.test',
    'https://user:pass@example.test',
    'https://host/path?token=a',
    'file:///c:/a',
  ]) {
    assert.throws(() => normalizeProvider({ ...target, baseUrl: url }))
  }
})
test('汇总按范围取材，附加 UP 主和 BV 链接，保留历史报告并跳过重复请求', async (t) => {
  const { o, day, file, root } = await fixture(t)
  const folder = join(day, '创作者', '视频')
  await mkdir(folder, { recursive: true })
  await writeFile(
    join(folder, 'metadata.json'),
    JSON.stringify({ bvid: 'BV1xx411c7mD', url: 'PRIVATE_URL' }),
  )
  await writeFile(dailyFile(root, date, '*'), source + 'PRIVATE_SUBTITLE')
  let calls = 0
  const ask = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    calls++
    assert.equal(input, target.baseUrl + '/chat/completions')
    assert.equal(init?.redirect, 'error')
    assert.deepEqual(init?.headers, { 'Content-Type': 'application/json', Authorization: 'Bearer fake' })
    assert.match(String(init?.body), /创作者/)
    assert.doesNotMatch(String(init?.body), /PRIVATE|bplus-test-|SESSDATA|Bearer/)
    return answer()
  }
  const run = () => generateReport(o, 'fake', new AbortController().signal, nop, ask)
  assert.ok((await run()).skipped)
  assert.equal(calls, 0)
  await writeFile(file, source)
  const first = await run()
  assert.ok(first.report)
  const path = join(day, first.report)
  const report = await readFile(path, 'utf8')
  assert.match(report, /https:\/\/www.bilibili.com\/video\/BV1xx411c7mD/)
  assert.match(report, /创作者/)
  assert.ok((await run()).skipped)
  assert.equal(calls, 1)
  await writeFile(file, source + '新内容')
  assert.notEqual((await run()).report, first.report)
  assert.equal(await readFile(path, 'utf8'), report)
  assert.equal(await readFile(file, 'utf8'), source + '新内容')
})
test('长字幕完整地发送一次，超出上下文、网络错误与取消均不保存残缺报告', async (t) => {
  const { o, day, file } = await fixture(t)
  await writeFile(file, source + '甲'.repeat(14500) + '末尾')
  let calls = 0,
    last = false
  const fake = async (_: unknown, init?: RequestInit) => {
    calls++
    if (String(init?.body).includes('末尾')) last = true
    return answer()
  }
  const abort = new AbortController()
  abort.abort()
  await assert.rejects(generateReport(o, '', abort.signal, nop, fake))
  assert.equal(calls, 0)
  await assert.rejects(
    generateReport(
      o,
      '',
      new AbortController().signal,
      nop,
      async () => new Response('private', { status: 401 }),
    ),
    /鉴权/,
  )
  for (const [status, error] of [
    [413, 'large'],
    [400, 'context_length_exceeded'],
  ] as const) {
    let attempts = 0
    await assert.rejects(
      generateReport(o, '', new AbortController().signal, nop, async () => {
        attempts++
        return Response.json({ error: { code: error } }, { status })
      }),
      /减少勾选/,
    )
    assert.equal(attempts, 1)
  }
  await assert.rejects(
    generateReport(o, '', new AbortController().signal, nop, async () =>
      Response.json({ choices: [{ finish_reason: 'length', message: { content: '不完整' } }] }),
    ),
    /截断/,
  )
  assert.equal((await readdir(day)).filter((n) => n.endsWith('.md')).length, 0)
  await generateReport(o, '', new AbortController().signal, nop, fake)
  assert.equal(calls, 1)
  assert.ok(last)
})
test('跨日期合并已勾选的视频，按 BV 去重，读取多 P JSON，排除其他语言和未勾选的字幕', async (t) => {
  const { root, o, file, day } = await fixture(t)
  const video = join(day, '创作者', '2026-12-13_测试')
  const dir = join(video, 'subtitles')
  await mkdir(dir, { recursive: true })
  const meta = {
    bvid: 'BV1xx411c7mD',
    title: '原视频',
    downloaded: [
      { page: 2, language: 'ai-zh', jsonPath: 'moved/2.json' },
      { page: 1, language: 'en', txtPath: 'en.txt' },
      { page: 1, language: 'zh-CN', jsonPath: '1.json' },
    ],
  }
  await writeFile(join(video, 'metadata.json'), JSON.stringify(meta))
  const bcc = (content: string) => JSON.stringify({ body: [{ content }] })
  await writeFile(join(dir, '2.json'), bcc('第二部分'))
  await writeFile(join(dir, '1.json'), bcc('第一部分' + '甲'.repeat(14000)))
  await writeFile(join(dir, 'en.txt'), 'ENGLISH_PRIVATE')
  await writeFile(file, source + '\n标题: 未勾选\nID: BV2xx411c7mD\n字幕: PRIVATE\n')
  const other = join(root, '本地合集', 'BV3xx411c7mD')
  await mkdir(join(other, 'subtitles'), { recursive: true })
  await writeFile(
    join(other, 'metadata.json'),
    JSON.stringify({
      bvid: 'BV3xx411c7mD',
      title: '另一视频',
      publishedAt: new Date(2026, 11, 14, 12).getTime() / 1000,
      downloaded: [{ page: 1, language: 'zh', txtPath: '../zh.txt' }],
    }),
  )
  await writeFile(join(other, 'subtitles', 'zh.txt'), '跨天字幕')
  const list = await listLibrary(root)
  assert.deepEqual(
    list.map((v) => v.day),
    [date, '2026-12-14', '2026-12-13'],
  )
  assert.equal(list.at(-1)?.creator, '创作者')
  assert.deepEqual(list.at(-1)?.folders, [group])
  assert.doesNotMatch(JSON.stringify(list), /PRIVATE|第一部分|跨天字幕|bplus-test-/)
  const selected = list.slice(1).map(({ id, fingerprint }) => ({ id, fingerprint }))
  let calls = 0
  const request = async (_: unknown, init?: RequestInit) => {
    calls++
    const body = JSON.parse(String(init?.body))
    assert.match(body.messages[0].content, /综合分析/)
    const text = body.messages[1].content
    assert.match(text, /跨天字幕[\s\S]+第一部分[\s\S]+第二部分/)
    assert.equal(text.match(/BV1xx411c7mD/g)?.length, 1)
    assert.doesNotMatch(text, /PRIVATE|未勾选|这是测试字幕|bplus-test-|本地合集/)
    return answer()
  }
  const run = () => generateReport({ ...o, selected }, '', new AbortController().signal, nop, request)
  const result = await run()
  assert.ok(result.report)
  const md = await readFile(join(reportFolder(root), result.report), 'utf8')
  assert.match(md, /2026-12-13 至 2026-12-14/)
  assert.doesNotMatch(md, /BV2xx411c7mD/)
  assert.ok((await run()).skipped)
  await writeFile(join(dir, '2.json'), bcc('已更换的字幕'))
  await assert.rejects(run(), /重新勾选/)
  await rm(other, { recursive: true })
  await assert.rejects(run(), /重新勾选/)
  assert.equal(calls, 1)
})
test('只选择一个视频时，旧汇总可独立取材，不需要 Cookie 或重新下载', async (t) => {
  const { root, store, config, file } = await fixture(t)
  await writeFile(file, source + '\n标题: 其他视频\nID: BV2xx411c7mD\n字幕: PRIVATE\n')
  const item = (await listLibrary(root)).find((v) => v.id === 'BV1xx411c7mD')!
  const selected = [{ id: item.id, fingerprint: item.fingerprint }]
  let calls = 0
  const q = new Queue(
    store,
    '',
    () => assert.fail('手动总结不需要读取 B 站 Cookie'),
    nop,
    undefined,
    () => '',
    async (_, init) => {
      calls++
      assert.match(String(init?.body), /这是测试字幕/)
      assert.doesNotMatch(String(init?.body), /PRIVATE|BV2xx411c7mD/)
      return answer()
    },
  )
  q.submit({ kind: 'summary', config, date, selected, target, input: '单个视频' })
  await idle(q)
  assert.equal(calls, 1)
  assert.equal(q.jobs[0].status, 'done')
  assert.equal(q.jobs[0].dir, reportFolder(root))
  assert.doesNotMatch(
    JSON.stringify(store.sql.prepare('select * from tasks').all()),
    /PRIVATE|这是测试字幕/,
  )
})
test('已保存的五条选择可以跨重启重试，断流时不落盘，重试只请求一次且不下载', async (t) => {
  const { root, store, config, file } = await fixture(t)
  await writeFile(
    file,
    Array.from(
      { length: 6 },
      (_, i) =>
        '标题: 测试' +
        i +
        '\nID: BV' +
        i +
        'xx411c7mD\n字幕: ' +
        (i === 5 ? '未选择的正文' : '原始字幕' + i),
    ).join('\n\n'),
  )
  const selected = (await listLibrary(root))
    .filter((v) => v.id[2] !== '5')
    .map(({ id, fingerprint }) => ({ id, fingerprint }))
  let calls = 0
  const queue = () =>
    new Queue(
      store,
      '',
      () => assert.fail('不能使用 B 站 Cookie'),
      nop,
      undefined,
      () => '',
      async (_, init) => {
        calls++
        const body = JSON.parse(String(init?.body))
        assert.ok(body.stream)
        assert.equal(body.messages[1].content.match(/原始字幕/g).length, 5)
        assert.doesNotMatch(body.messages[1].content, /未选择的正文/)
        const event = 'data: {"choices":[{"delta":{"content":"总结正文"}}]}\n\n'
        return new Response(calls === 1 ? event : event + 'data: [DONE]\n\n')
      },
    )
  const first = queue()
  first.submit({ kind: 'summary', config, date, selected, target, input: '五个视频' })
  await idle(first)
  assert.equal(first.jobs[0].status, 'failed')
  assert.match(first.jobs[0].message, /中断/)
  assert.equal(calls, 1)
  assert.equal(first.jobs[0].report, undefined)
  await assert.rejects(readdir(reportFolder(root)), { code: 'ENOENT' })
  const retry = queue()
  retry.retry(first.jobs[0].id)
  await idle(retry)
  assert.equal(calls, 2)
  assert.equal(retry.jobs[0].status, 'done')
  const report = await readFile(join(retry.jobs[0].dir, retry.jobs[0].report!), 'utf8')
  assert.match(report, /总结正文/)
  assert.equal(report.match(/https:\/\/www.bilibili.com\/video\//g)?.length, 5)
})
test('定时更新按分组补跑当天，跨重启不重复，下载后串行总结，次日可再次触发', async (t) => {
  const { store, config, dbPath, file } = await fixture(t)
  store.save({ mid: '10', name: '示例', group })
  store.save({ mid: '20', name: '其他', group: '学习' })
  Object.assign(config.modes.sub, {
    from: '2026-01-01',
    to: '2026-01-03',
    today: false,
    incremental: false,
    text: 'off',
  })
  let calls = 0
  const makeApi = () => {
    const api = new Api('private', new AbortController().signal, 0)
    api.list = async (input, _, p) => {
      assert.equal(typeof input === 'object' && input.mid, '10')
      assert.equal(p.from, date)
      assert.equal(p.to, date)
      assert.equal(p.incremental, true)
      assert.equal(p.text, 'merge')
      return {
        name: '示例',
        videos: [{ title: '示例视频', bvid: 'BV1xx411c7mD', created: now.valueOf() / 1000 }],
      }
    }
    api.pages = async () => [{ cid: 1, page: 1 }]
    api.player = async () => ({
      subtitle: { subtitles: [{ lan: 'zh', lan_doc: '中文', subtitle_url: 'test' }] },
    })
    api.media = async () => Response.json({ body: [{ from: 0, to: 1, content: '新字幕' }] })
    return api
  }
  const q = new Queue(
    store,
    '',
    () => '',
    nop,
    makeApi,
    () => '',
    async () => {
      calls++
      assert.match(await readFile(file, 'utf8'), /新字幕/)
      return answer()
    },
  )
  assert.equal(tick(store, q, config, defaultPlan, target, now), false)
  assert.equal(tick(store, q, config, plan, target, new Date(2026, 11, 15, 19, 29)), false)
  assert.equal(nextRun(store, plan, now), '等待补跑')
  assert.ok(tick(store, q, config, plan, target, now))
  assert.ok(!tick(store, q, config, plan, target, now))
  await idle(q)
  assert.deepEqual(
    q.jobs.map((j) => j.status),
    ['done', 'done'],
  )
  assert.equal(q.jobs[0].kind, 'summary')
  assert.equal(calls, 1)
  assert.equal(config.modes.sub.from, '2026-01-01')
  assert.equal(nextRun(store, plan, now), '2026-12-16 19:30')
  const reopened = new Store(dbPath)
  try {
    const fresh = new Queue(reopened, '', () => '', nop)
    assert.ok(!tick(reopened, fresh, config, plan, target, now))
    assert.ok(
      tick(reopened, fresh, config, { ...plan, group: '缺失' }, target, new Date(2026, 11, 16, 19, 30)),
    )
    assert.match(reopened.get('lastSchedule')!, /没有匹配/)
  } finally {
    reopened.sql.close()
  }
  assert.ok(tick(store, q, config, { ...plan, time: '20:15' }, target, now))
  await idle(q)
  assert.equal(q.jobs[0].status, 'skipped')
  assert.equal(calls, 1)
})
test('AI 总结失败可按原日期范围重试，任务数据库不记录模型密钥或字幕正文', async (t) => {
  const { store, file, config } = await fixture(t)
  await writeFile(file, source)
  let retry = false
  const q = new Queue(
    store,
    '',
    () => '',
    nop,
    undefined,
    () => 'test-key-private',
    async () => (retry ? answer() : new Response('test-key-private', { status: 500 })),
  )
  q.submit(summarySpec(config, target, date, group))
  await idle(q)
  assert.equal(q.jobs[0].status, 'failed')
  retry = true
  q.retry(q.jobs[0].id)
  await idle(q)
  assert.equal(q.jobs[0].status, 'done')
  assert.ok(q.jobs[0].report)
  assert.doesNotMatch(
    JSON.stringify(store.sql.prepare('select * from tasks').all()),
    /test-key-private|这是测试字幕/,
  )
})
