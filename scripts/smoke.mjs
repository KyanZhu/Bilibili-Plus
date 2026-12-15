import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { resolve, join } from 'node:path'
import { mkdtemp, mkdir, rm, writeFile, readFile, stat } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { fixtureBin } from './fixture-bin.mjs'
assert.ok(fixtureBin, '请在 PATH 或 BPLUS_FFMPEG_DIR 中提供生成测试视频所需的 FFmpeg 和 FFprobe')
const packaged = process.argv.includes('--packaged')
const unpacked = resolve(process.env.BPLUS_UNPACKED || 'release/win-unpacked')
const dest = resolve('output/playwright')
await mkdir(dest, { recursive: true })
const dir = await mkdtemp(join(tmpdir(), 'bplus-smoke-'))
const db = new DatabaseSync(join(dir, 'bilibili-plus.sqlite'))
db.exec(
  'CREATE TABLE members(mid TEXT PRIMARY KEY, name TEXT NOT NULL,grp TEXT NOT NULL); CREATE TABLE groups(name TEXT PRIMARY KEY COLLATE NOCASE)',
)
for (const n of ['科技', '纪录片', '学习']) db.prepare('INSERT INTO groups VALUES(?)').run(n)
for (const [i, n] of [
  '星河观测站',
  '硬件实验室',
  '晚风放映厅',
  '一只橘子',
  '树下读书',
  '地球笔记',
  '蓝色海岸',
].entries())
  db.prepare('INSERT INTO members VALUES(?,?,?)').run(
    String(8604152 + i),
    n,
    ['科技', '纪录片', '学习'][i % 3],
  )
db.close()
const cache = join(dir, 'cache', 'test')
await mkdir(cache, { recursive: true })
await writeFile(
  join(cache, 'videoInfo.json'),
  JSON.stringify({ title: '测试视频', status: 'completed', p: 1 }),
)
const tool = join(fixtureBin, 'ffmpeg.exe')
const m4s = join(cache, 'stream.m4s')
execFileSync(
  tool,
  [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=red:size=160x90:duration=1',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=450:duration=1',
    '-c:v',
    'libx264',
    '-c:a',
    'aac',
    '-f',
    'mp4',
    m4s,
  ],
  { windowsHide: true },
)
await writeFile(m4s, Buffer.concat([Buffer.from('000000000'), await readFile(m4s)]))
const executablePath = packaged
  ? join(unpacked, 'Bilibili Plus.exe')
  : createRequire(import.meta.url)('electron')
const app = await electron.launch({
  executablePath,
  args: [...(packaged ? [] : ['.']), '--user-data-dir=' + dir, '--bplus-test'],
  timeout: 18000,
})
const issues = []
const requests = []
const server = createServer(async (req, res) => {
  let input = ''
  req.setEncoding('utf8')
  for await (const piece of req) input += piece
  requests.push({ url: req.url, headers: req.headers, body: JSON.parse(input) })
  const test = JSON.parse(input).messages.length === 1
  const chunk = (content) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n'
  res.setHeader('content-type', 'text/event-stream; charset=utf-8')
  res.write(': keep-alive\n\n')
  res.write(chunk(test ? 'O' : '## 天文观测\n'))
  setTimeout(() => res.end(chunk(test ? 'K' : '本日测试日报。') + 'data: [DONE]\n\n'), 80)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
try {
  const page = await app.firstWindow({ timeout: 15000 })
  await app.evaluate(({ shell }) => {
    globalThis.opened = []
    shell.openExternal = async (url) => {
      globalThis.sourceUrl = url
    }
    shell.openPath = async (path) => {
      globalThis.opened.push(path)
      return ''
    }
  })
  page.setDefaultTimeout(4500)
  page.on('pageerror', (err) => issues.push(err.message))
  page.on('console', (m) => {
    if (m.type() === 'error') issues.push(m.text())
  })
  const snap = async (n) => {
    await page.screenshot({ path: join(dest, n + '.png') })
  }
  const click = async (name) => page.getByRole('button', { name, exact: true }).first().click()
  await page.waitForTimeout(500)
  await snap('daily')
  const lamp = await page.locator('.lamp').first().boundingBox()
  assert.equal(lamp.width, lamp.height)
  assert.equal(await page.locator('tbody tr').count(), 7)
  await click('下载选项')
  await page.getByLabel('发布日期', { exact: true }).selectOption('range')
  await page.getByLabel('起始日期').fill('2026-12-13')
  await page.waitForFunction(() => document.querySelector('[aria-label="起始日期"]').value === '2026-12-13')
  await page.getByLabel('结束日期').fill('2026-12-15')
  await page.getByText('发布日期　2026-12-13 至 2026-12-15', { exact: false }).first().waitFor()
  const start = await page.getByLabel('起始日期').boundingBox(),
    end = await page.getByLabel('结束日期').boundingBox()
  assert.equal(start.y, end.y)
  await snap('pref')
  await click('完成')
  await page.getByRole('button', { name: '按日期下载' }).waitFor()
  await snap('date-range')
  await page.getByTitle('更改发布日期').click()
  await page.getByLabel('发布日期', { exact: true }).selectOption('today')
  await click('完成')
  await page.getByRole('button', { name: '更新订阅' }).waitFor()
  await click('新建分组')
  await page.getByPlaceholder('分组名称').fill('示例分组')
  await click('确认')
  await page.getByText('还没有订阅').waitFor()
  await click('字幕下载')
  await click('AI 总结')
  await page.getByText('前往 AI 设置').waitFor()
  await click('关闭')
  const tabs = page.locator('main:visible .tabs button')
  assert.deepEqual(await tabs.allTextContents(), ['链接批量下载', 'UP 主下载', '合集下载'])
  assert.equal(await tabs.first().getAttribute('class'), 'current')
  await snap('video')
  await page.locator('textarea').fill('不是视频链接')
  await click('开始下载')
  await page.locator('main:visible').getByText('失败', { exact: true }).first().waitFor()
  await click('任务中心')
  await snap('tasks')
  await app.evaluate(() => {
    process.env.PATH = ''
  })
  await click('设置')
  await page.getByText('缓存转换需要 FFmpeg').waitFor()
  assert.equal(await page.getByText('导入旧版订阅').count(), 0)
  await page.getByLabel('接口地址').fill('http://127.0.0.1:' + server.address().port + '/v1')
  await page.getByLabel('模型名称').fill('fixture-model')
  await page.getByLabel('API 密钥').fill('fixture-secret')
  assert.ok(await page.getByRole('button', { name: '测试接口' }).isDisabled())
  await click('保存 AI 设置')
  await page.getByText('AI 设置已保存').waitFor()
  await page.getByPlaceholder('已加密保存，留空保持不变').waitFor()
  await click('测试接口')
  await page.getByText(/接口测试成功/).waitFor()
  assert.equal(requests.length, 1)
  const probe = requests.shift()
  assert.equal(probe.body.stream, true)
  assert.deepEqual(probe.body.messages, [{ role: 'user', content: '只回复 OK' }])
  assert.equal(probe.headers.authorization, 'Bearer fixture-secret')
  assert.equal(probe.headers.cookie, undefined)
  await click('打开字幕目录')
  await page.locator('main:visible select').first().selectOption('dark')
  await page.waitForTimeout(150)
  await snap('settings')
  await click('缓存转换')
  await page.getByText('缓存转换需要 FFmpeg').waitFor()
  await page.getByText('可转换', { exact: true }).waitFor()
  assert.ok(await page.getByRole('button', { name: '开始转换' }).isDisabled())
  await snap('cache-missing')
  if (process.argv.includes('--install-ffmpeg')) {
    await click('下载安装')
    const result = page
      .locator('main:visible [role=status]')
      .filter({ hasText: /应用已安装|失败|超时|异常/ })
    await result.waitFor({ timeout: 180000 })
    await snap('cache-installed')
    assert.match(await result.innerText(), /应用已安装/)
    await click('重新检测 FFmpeg')
    await page.getByText('应用已安装').waitFor()
  } else {
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
      process.env.PATH = dir
    }, fixtureBin)
    await click('选择 FFmpeg 目录')
    await page.getByText('手动指定').waitFor()
    await click('恢复自动检测')
    await page.getByText('系统 PATH').waitFor()
  }
  await click('打开缓存目录')
  await click('打开输出目录')
  await page.waitForTimeout(350)
  assert.deepEqual(
    await app.evaluate(() => globalThis.opened),
    ['downloads', 'cache', 'converted'].map((f) => join(dir, f)),
  )
  for (const name of ['downloads', 'converted']) assert.ok((await stat(join(dir, name))).isDirectory())
  await snap('cache')
  assert.equal(await page.getByLabel('同时下载对应字幕').isChecked(), false)
  await click('开始转换')
  await click('任务中心')
  await page
    .locator('main:visible')
    .getByText('已完成', { exact: true })
    .first()
    .waitFor({ timeout: 15000 })
  assert.ok((await stat(join(dir, 'converted', '测试视频.mp4'))).size > 1000)
  await click('缓存转换')
  await page.getByText('已转换', { exact: true }).waitFor()
  await click('字幕下载')
  assert.equal(await page.locator('textarea').inputValue(), '不是视频链接')
  await click('每日订阅')
  await click('定时更新')
  await page.getByLabel('每天自动更新订阅').check()
  await page.getByLabel('订阅范围').selectOption('示例分组')
  await page.getByLabel('本地时间').fill('00:00')
  await page.getByLabel('有新增字幕时自动生成 AI 日报').check()
  await snap('schedule')
  await click('保存计划')
  await click('每天 00:00')
  await page.getByText(/没有匹配的订阅/).waitFor()
  await page.getByLabel('每天自动更新订阅').uncheck()
  await click('保存计划')
  await page.getByRole('button', { name: '定时更新' }).waitFor()
  const day = join(dir, 'downloads', '每日订阅', '2026-12-13')
  await mkdir(join(day, '星河观测站', 'BV1xx411c7mD'), { recursive: true })
  await writeFile(
    join(day, '星河观测站', 'BV1xx411c7mD', 'metadata.json'),
    JSON.stringify({ bvid: 'BV1xx411c7mD' }),
  )
  await writeFile(
    join(day, '2026-12-13-科技.txt'),
    '标题: 望远镜中的木星\nID: BV1xx411c7mD\n字幕: 这是测试字幕。\n\n标题: 未选择的视频\nID: BV3xx411c7mD\n字幕: PRIVATE\n',
  )
  const second = join(dir, 'downloads', '硬件实验室', '2026-12-14_探测器')
  await mkdir(join(second, 'subtitles'), { recursive: true })
  await writeFile(
    join(second, 'metadata.json'),
    JSON.stringify({
      bvid: 'BV2xx411c7mD',
      title: '行星探测器如何传回图像',
      creator: '硬件实验室',
      downloaded: [{ page: 1, language: 'ai-zh', jsonPath: 'p01-ai-zh.json' }],
    }),
  )
  await writeFile(
    join(second, 'subtitles', 'p01-ai-zh.json'),
    JSON.stringify({ body: [{ content: '测试长字幕' + '甲'.repeat(14500) + '末尾' }] }),
  )
  await click('AI 总结')
  const days = page.locator('.picker-day strong')
  await page.getByLabel('全选 2026-12-14').waitFor()
  assert.deepEqual(await days.allTextContents(), ['2026-12-14', '2026-12-13'])
  await page.getByLabel('日期排序').selectOption('asc')
  assert.deepEqual(await days.allTextContents(), ['2026-12-13', '2026-12-14'])
  await page.getByLabel('日期排序').selectOption('desc')
  await page.getByLabel('全选 2026-12-14').check()
  const search = page.getByPlaceholder('搜索标题、UP 主、BV 号或日期')
  await search.fill('星河')
  assert.equal(await page.locator('.picker-video').count(), 1)
  await page.getByLabel('望远镜中的木星').check()
  await click('只看已选')
  assert.equal(await page.locator('.picker-video').count(), 2)
  await click('显示全部')
  await page.getByTitle('刷新本地字幕').click()
  await page.getByLabel('全选 2026-12-14').waitFor()
  assert.equal(await page.locator('.picker-video input:checked').count(), 2)
  assert.equal(requests.length, 0)
  await snap('ai')
  await click('生成合集总结')
  await click('查看总结')
  await page.getByText(/本日测试日报/).waitFor()
  await page.getByRole('heading', { name: '视频来源' }).waitFor()
  await page.getByTitle('用默认浏览器查看原视频').last().click()
  assert.equal(
    await app.evaluate(() => globalThis.sourceUrl),
    'https://www.bilibili.com/video/BV1xx411c7mD',
  )
  await snap('report')
  await click('关闭')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, '/v1/chat/completions')
  assert.equal(requests[0].headers.authorization, 'Bearer fixture-secret')
  assert.equal(requests[0].headers.cookie, undefined)
  assert.equal(requests[0].body.model, 'fixture-model')
  assert.equal(requests[0].body.stream, true)
  assert.match(requests[0].body.messages[1].content, /星河观测站/)
  assert.match(requests[0].body.messages[1].content, /末尾[\s\S]+这是测试字幕/)
  assert.doesNotMatch(JSON.stringify(requests[0].body), /fixture-secret|bplus-smoke-|PRIVATE|BV3xx411c7mD/)
  const saved = new DatabaseSync(join(dir, 'bilibili-plus.sqlite'), { readOnly: true })
  assert.ok(saved.prepare("select length(v) len from kv where k='modelKey'").get().len > 20)
  assert.ok(!JSON.stringify(saved.prepare('select * from kv').all()).includes('fixture-secret'))
  assert.ok(!JSON.stringify(saved.prepare('select * from tasks').all()).includes('fixture-secret'))
  saved.close()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(970, 685))
  await page.waitForTimeout(200)
  assert.equal(await page.locator('main:visible').evaluate((el) => el.scrollWidth > el.clientWidth), false)
  await snap('dark')
  await click('AI 总结')
  await page.getByLabel('全选 2026-12-13').waitFor()
  assert.equal(await page.locator('.picker-video input:checked').count(), 0)
  await page.getByLabel('望远镜中的木星').check()
  await page.getByRole('button', { name: '生成总结', exact: true }).waitFor()
  assert.equal(
    await page
      .locator('dialog')
      .evaluate((el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight),
    false,
  )
  await snap('ai-small')
  await click('生成总结')
  await page.locator('main:visible').getByText('已生成 AI 总结 · 1 个视频', { exact: true }).waitFor()
  assert.equal(requests.length, 2)
  assert.match(requests[1].body.messages[1].content, /这是测试字幕/)
  assert.doesNotMatch(requests[1].body.messages[1].content, /PRIVATE|测试长字幕|BV2xx411c7mD/)
  assert.deepEqual(issues, [])
  console.log('Electron UI OK', packaged ? 'packaged' : 'development')
} finally {
  server.close()
  await app.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
}
