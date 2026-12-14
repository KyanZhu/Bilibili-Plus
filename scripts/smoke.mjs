import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { resolve, join } from 'node:path'
import { mkdtemp, mkdir, rm, writeFile, readFile, stat } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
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
const tool = resolve(packaged ? join(unpacked, 'resources/bin') : 'resources/bin', 'ffmpeg.exe')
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
try {
  const page = await app.firstWindow({ timeout: 15000 })
  await app.evaluate(({ shell }) => {
    globalThis.opened = []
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
  const tabs = page.locator('main:visible .tabs button')
  assert.deepEqual(await tabs.allTextContents(), ['链接批量下载', 'UP 主下载', '合集下载'])
  assert.equal(await tabs.first().getAttribute('class'), 'current')
  await snap('video')
  await page.locator('textarea').fill('不是视频链接')
  await click('开始下载')
  await page.locator('main:visible').getByText('失败', { exact: true }).first().waitFor()
  await click('任务中心')
  await snap('tasks')
  await click('设置')
  await click('打开字幕目录')
  await page.locator('main:visible select').first().selectOption('dark')
  await page.waitForTimeout(150)
  await snap('settings')
  await click('缓存转换')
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
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(970, 685))
  await page.waitForTimeout(200)
  assert.equal(await page.locator('main:visible').evaluate((el) => el.scrollWidth > el.clientWidth), false)
  await snap('dark')
  assert.deepEqual(issues, [])
  console.log('Electron UI OK', packaged ? 'packaged' : 'development')
} finally {
  await app.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
}
