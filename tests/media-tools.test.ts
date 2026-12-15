import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fixtureBin } from '../scripts/fixture-bin.mjs'
import { MediaTools, systemDirs } from '../src/media-tools'
import { Store } from '../src/store'
import { essentials } from '../src/types'

const extractor = resolve('node_modules/7zip-bin/win/x64/7za.exe')
const archive = process.env.BPLUS_FFMPEG_ARCHIVE
async function fixture(t: TestContext, request: ConstructorParameters<typeof MediaTools>[4]) {
  const root = await mkdtemp(join(tmpdir(), 'bplus-tools-'))
  const store = new Store(':memory:')
  const previous = process.env.PATH
  process.env.PATH = ''
  t.after(async () => {
    process.env.PATH = previous
    store.sql.close()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const states: string[] = []
  const create = (): MediaTools => {
    const tools: MediaTools = new MediaTools(
      store,
      root,
      extractor,
      () => states.push(tools.status.phase),
      request,
    )
    return tools
  }
  const tools = create()
  await tools.detect()
  assert.equal(tools.status.phase, 'missing')
  return { tools, store, root, create, states }
}

test('只搜索 PATH 中明确列出的本地绝对目录，忽略当前目录和网络共享', () => {
  const dir = resolve('fixture with spaces')
  assert.deepEqual(systemDirs(';"' + dir + '";.;..;tools;' + dir + ';\\\\server\\media;'), [dir])
})

test('检测不联网，指定目录须含完整的程序对，失效后可恢复自动检测', async (t) => {
  const { tools, root, store, create } = await fixture(t, async () => {
    throw Error('不应联网')
  })
  await writeFile(join(root, 'ffmpeg.exe'), '')
  await assert.rejects(tools.choose(root), /ffprobe.exe/)
  assert.equal(store.get('ffmpegDir'), undefined)
  await assert.rejects(tools.requireDirectory(), /ffprobe.exe/)
  if (!fixtureBin) return
  await tools.choose(fixtureBin)
  assert.equal(store.get('ffmpegDir'), fixtureBin)
  await assert.rejects(tools.choose(root), /ffprobe.exe/)
  const fresh = create()
  assert.equal(await fresh.requireDirectory(), fixtureBin)
  assert.ok(fresh.status.phase === 'ready' && fresh.status.source === 'manual')
  store.set('ffmpegDir', root)
  process.env.PATH = root + ';' + fixtureBin
  await tools.detect()
  assert.ok(tools.status.phase === 'missing' && tools.status.manual)
  await tools.detect(true)
  assert.equal(store.get('ffmpegDir'), '')
  assert.equal(await tools.requireDirectory(), fixtureBin)
  assert.deepEqual(tools.status, { ...fresh.status, source: 'system' })
})

test('网络中断、截断或等长错误内容均不能激活，清理临时文件并保留原设置', async (t) => {
  let count = 0
  const { tools, root, store, states } = await fixture(t, async (url, init) => {
    assert.match(url, /^https:\/\/github\.com\/GyanD\/codexffmpeg\/releases\/download\//)
    assert.equal(init.credentials, 'omit')
    assert.equal(init.headers, undefined)
    count++
    if (count === 1) throw Error('offline')
    if (count === 2) return new Response('truncated')
    return new Response(new Uint8Array(essentials.bytes))
  })
  const old = join(root, 'previous')
  await mkdir(old)
  store.set('ffmpegManaged', old)
  store.set('ffmpegDir', old)
  for (const reason of [/下载失败/, /校验失败/, /校验失败/]) {
    await tools.install()
    assert.ok(tools.status.phase === 'missing')
    assert.match(tools.status.message || '', reason)
    assert.deepEqual(await readdir(root), ['previous'])
    assert.equal(store.get('ffmpegManaged'), old)
    assert.equal(store.get('ffmpegDir'), old)
  }
  assert.ok(!states.includes('extracting'))
})

test('安装互斥并可取消，取消后可重试', async (t) => {
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })
  let count = 0
  const { tools, root } = await fixture(t, async (_url, { signal }) => {
    if (++count > 1) return new Response('retry', { status: 503 })
    markStarted()
    return new Promise((_resolve, reject) =>
      signal!.addEventListener('abort', () => reject(signal!.reason)),
    )
  })
  const installing = tools.install()
  await started
  assert.ok(tools.installing)
  await tools.install()
  assert.equal(count, 1)
  tools.cancel()
  await installing
  assert.equal(tools.installing, false)
  assert.ok(tools.status.phase === 'missing')
  assert.match(tools.status.message || '', /已取消/)
  assert.deepEqual(await readdir(root), [])
  await tools.install()
  assert.equal(count, 2)
})

test('Essentials 实包离线安装、许可保留、重启复用、缺失时重新检测', async (t) => {
  if (!archive) return t.skip('设置 BPLUS_FFMPEG_ARCHIVE 后验证固定版本 7z')
  let count = 0
  const { tools, root, states, create } = await fixture(t, async () => {
    count++
    return new Response(new Uint8Array(await readFile(archive)))
  })
  await tools.install()
  const status = tools.status
  assert.ok(status.phase === 'ready' && status.source === 'managed', JSON.stringify(status))
  assert.ok(states.includes('extracting'))
  assert.ok(status.version.startsWith(essentials.version + '-'))
  assert.deepEqual((await readdir(status.dir)).sort(), ['ffmpeg.exe', 'ffprobe.exe'])
  assert.deepEqual((await readdir(join(status.dir, '..'))).sort(), ['LICENSE', 'README.txt', 'bin'])
  assert.equal(
    (await readdir(root, { recursive: true })).some((f) => f.endsWith('.7z')),
    false,
  )
  const fresh = create()
  assert.equal(await fresh.requireDirectory(), status.dir)
  assert.equal(count, 1)
  await rm(join(status.dir, 'ffprobe.exe'))
  await assert.rejects(fresh.requireDirectory(), /ffprobe.exe/)
  assert.equal(fresh.status.phase, 'missing')
})
