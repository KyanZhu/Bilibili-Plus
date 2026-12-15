import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { essentials, type ToolStatus } from './types'
import type { Store } from './store'

const exec = promisify(execFile)
const build = 'ffmpeg-' + essentials.version + '-essentials_build'
const url =
  'https://github.com/GyanD/codexffmpeg/releases/download/' + essentials.version + '/' + build + '.7z'
const sha256 = '835b9a733445ba7a56a37a26cf7bde84e2f3ce7da2a8ec984276bb2abb1b922c'
const programs = ['ffmpeg', 'ffprobe']
const missing = '请选择包含 ffmpeg.exe 和 ffprobe.exe 的有效目录，或安装 FFmpeg。'
type Ready = Extract<ToolStatus, { phase: 'ready' }>
type FetchArchive = (url: string, init: RequestInit) => Promise<Response>
class InstallError extends Error {}

export function systemDirs(path = process.env.PATH || '') {
  return [
    ...new Set(
      path
        .split(delimiter)
        .map((s) => s.trim().replace(/^"(.*)"$/, '$1'))
        .filter((s) => isAbsolute(s) && !/^[\\/]/.test(s)),
    ),
  ]
}

async function hasPair(dir: string) {
  for (const name of programs) {
    if (!(await stat(join(dir, name + '.exe')).catch(() => undefined))?.isFile()) return false
  }
  return true
}

async function inspect(dir: string, source: Ready['source']): Promise<Ready | undefined> {
  if (!(await hasPair(dir))) return
  try {
    const versions = await Promise.all(
      programs.map(async (name) => {
        const { stdout } = await exec(join(dir, name + '.exe'), ['-version'], {
          windowsHide: true,
          timeout: 6000,
          maxBuffer: 65536,
        })
        const parts = stdout.trim().split(/\s+/, 3)
        if (parts[0] === name && parts[1] === 'version') return parts[2]
      }),
    )
    if (versions[0] && versions[1]) return { phase: 'ready', dir, source, version: versions[0] }
  } catch {
    // Invalid binaries and incomplete shared builds should not block other PATH entries.
  }
}

async function downloadArchive(
  file: string,
  request: FetchArchive,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  const response = await request(url, { signal, credentials: 'omit', cache: 'no-store' })
  if (!response.ok || !response.body || (response.url && !response.url.startsWith('https://')))
    throw new InstallError('下载失败，请检查 GitHub 连接或选择本机目录。')
  const hash = createHash('sha256')
  let size = 0
  await pipeline(
    async function* () {
      const reader = response.body!.getReader()
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          size += value.byteLength
          if (size > essentials.bytes) throw new InstallError('安装包大小异常，已停止安装。')
          hash.update(value)
          progress(Math.floor((size / essentials.bytes) * 100))
          yield value
        }
      } finally {
        await reader.cancel().catch(() => {})
      }
    },
    createWriteStream(file, { flags: 'wx' }),
    { signal },
  )
  if (size !== essentials.bytes || hash.digest('hex') !== sha256)
    throw new InstallError('安装包校验失败，请重新下载。')
}

export class MediaTools {
  status: ToolStatus = { phase: 'idle' }
  private controller?: AbortController
  constructor(
    private store: Pick<Store, 'get' | 'set' | 'transaction'>,
    private root: string,
    private extractor: string,
    private changed: () => void,
    private request: FetchArchive = fetch,
  ) {}

  get installing() {
    return !!this.controller
  }

  private update(status: ToolStatus) {
    this.status = status
    this.changed()
  }

  async detect(auto = false) {
    if (this.installing || this.status.phase === 'checking') return
    if (auto) this.store.set('ffmpegDir', '')
    const manual = this.store.get('ffmpegDir')
    const managed = this.store.get('ffmpegManaged')
    this.update({ phase: 'checking' })
    if (manual) {
      this.update(
        (await inspect(manual, 'manual')) ?? {
          phase: 'missing',
          manual: true,
          message: '指定目录中的 FFmpeg 或 FFprobe 已不可用。',
        },
      )
      return
    }
    const installed = managed && (await inspect(managed, 'managed'))
    if (installed) return this.update(installed)
    for (const dir of systemDirs()) {
      const found = await inspect(dir, 'system')
      if (found) return this.update(found)
    }
    this.update({ phase: 'missing' })
  }

  async choose(folder: string) {
    if (this.installing || this.status.phase === 'checking') return
    const previous = this.status
    this.update({ phase: 'checking' })
    try {
      const found = (await inspect(folder, 'manual')) ?? (await inspect(join(folder, 'bin'), 'manual'))
      if (!found) throw Error(missing)
      this.store.set('ffmpegDir', found.dir)
      this.update(found)
    } catch (e) {
      this.update(previous)
      throw e
    }
  }

  async requireDirectory() {
    const current = this.status
    if (current.phase === 'ready' && (await hasPair(current.dir))) return current.dir
    if (this.installing || current.phase === 'checking') throw Error('请等待 FFmpeg 就绪后重试')
    await this.detect()
    if (this.status.phase !== 'ready') throw Error(missing)
    return this.status.dir
  }

  cancel() {
    this.controller?.abort()
  }

  async install() {
    if (this.installing || this.status.phase !== 'missing') return
    const manual = this.status.manual
    const controller = (this.controller = new AbortController())
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(600000)])
    this.update({ phase: 'downloading', percent: 0 })
    let stage: string | undefined
    let failure = '下载失败，请检查网络和磁盘空间，或选择本机目录。'
    try {
      await mkdir(this.root, { recursive: true })
      stage = await mkdtemp(join(this.root, 'ffmpeg-'))
      const file = join(stage, 'tools.7z')
      await downloadArchive(file, this.request, signal, (percent) => {
        if (this.status.phase === 'downloading' && this.status.percent !== percent)
          this.update({ phase: 'downloading', percent })
      })
      signal.throwIfAborted()
      failure = '解压失败，请检查磁盘空间或选择本机目录。'
      this.update({ phase: 'extracting', percent: 100 })
      const files = ['bin/ffmpeg.exe', 'bin/ffprobe.exe', 'LICENSE', 'README.txt']
      await exec(this.extractor, ['x', file, '-o' + stage, '-y', ...files.map((f) => join(build, f))], {
        windowsHide: true,
        signal,
        timeout: 120000,
      })
      await rm(file, { force: true })
      const found = await inspect(join(stage, build, 'bin'), 'managed')
      if (!found || found.version.split('-')[0] !== essentials.version)
        throw new InstallError('安装后验证失败，请检查系统环境。')
      signal.throwIfAborted()
      // Windows can lock a directory after probing an executable. Activate it in place.
      this.store.transaction(() => {
        this.store.set('ffmpegManaged', found.dir)
        this.store.set('ffmpegDir', '')
      })
      stage = undefined
      this.update(found)
    } catch (e) {
      const message = controller.signal.aborted
        ? '已取消安装。'
        : signal.aborted
          ? '下载超时，请重试或选择本机目录。'
          : e instanceof InstallError
            ? e.message
            : failure
      this.update({ phase: 'missing', message, manual })
    } finally {
      if (stage) await rm(stage, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
      this.controller = undefined
    }
  }
}
