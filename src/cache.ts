import { join, basename } from 'node:path'
import * as fs from 'node:fs/promises'
import { existsSync, createReadStream, createWriteStream, constants } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { spawn } from 'node:child_process'
import { safe, error } from './files'
import type { Cache } from './types'

const digits = (v: unknown) => (/^[1-9]\d*$/.test(String(v)) ? String(v) : undefined)
async function streams(folder: string) {
  return (await fs.readdir(folder, { withFileTypes: true }))
    .filter((f) => f.isFile() && /\.m4s$/i.test(f.name))
    .map((f) => join(folder, f.name))
    .sort()
}
export async function scan(root: string, out: string) {
  const folders = existsSync(join(root, 'videoInfo.json'))
    ? [root]
    : (await fs.readdir(root, { withFileTypes: true }))
        .filter((f) => f.isDirectory())
        .map((f) => join(root, f.name))
        .sort()
  const rows: Cache[] = []
  const counts = new Map<string, number>()
  for (const folder of folders) {
    const info = join(folder, 'videoInfo.json')
    if (!existsSync(info)) continue
    const row: Cache = { folder, title: basename(folder), file: '', size: 0, exists: false }
    rows.push(row)
    try {
      const v = JSON.parse((await fs.readFile(info, 'utf8')).replace(/^\uFEFF/, ''))
      if (typeof v.title !== 'string' || !v.title.trim()) throw Error('缺少视频标题')
      row.title = v.title.trim()
      row.p = Number(digits(v.p)) || undefined
      row.cid = digits(v.cid)
      row.bvid = String(v.bvid || v.bvId || v.bv_id || v.bv || '').match(/^BV\w{10}$/)?.[0]
      row.aid = digits(v.aid || v.avid)
      if (v.status != null && v.status !== 'completed') throw Error('缓存未完成')
      const files = await streams(folder)
      if (!files.length) throw Error('缺少 m4s 文件')
      for (const f of files) row.size += (await fs.stat(f)).size
      const key = safe(row.title, true).toLowerCase()
      counts.set(key, (counts.get(key) || 0) + 1)
    } catch (e) {
      row.issue = e instanceof SyntaxError ? '缓存信息损坏' : error(e)
    }
  }
  const used = new Set<string>()
  for (const row of rows.filter((r) => !r.issue)) {
    let stem = safe(row.title, true)
    const folder = safe(basename(row.folder)).slice(0, 36)
    const cid = row.cid || folder
    if (counts.get(stem.toLowerCase())! > 1)
      stem += ' [' + (row.p ? 'P' + String(row.p).padStart(2, '0') : cid) + ']'
    for (const suffix of ['', ' [' + cid + ']', ' [' + folder + ']']) {
      const file = stem + suffix + '.mp4'
      if (!used.has(file.toLowerCase())) {
        row.file = file
        used.add(file.toLowerCase())
        break
      }
    }
    if (!row.file) row.issue = '文件名冲突'
    row.exists = existsSync(join(out, row.file))
  }
  return rows
}
function run(file: string, args: string[], signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<string>((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = '',
      stderr = ''
    const stop = () => {
      child.kill()
    }
    signal.addEventListener('abort', stop, { once: true })
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-1000)))
    child.once('error', reject)
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) reject(signal.reason)
      else if (code !== 0) reject(Error(stderr.trim() || '视频处理失败 ' + code))
      else resolve(stdout)
    })
  })
}
export async function convert(
  row: Cache,
  out: string,
  bin: string,
  verify: boolean,
  signal: AbortSignal,
  progress: (msg: string, p: number) => void,
) {
  const target = join(out, row.file)
  if (existsSync(target)) return false
  await fs.mkdir(out, { recursive: true })
  const temp = await fs.mkdtemp(join(out, '.bplus-'))
  const partial = join(temp, 'video.mp4')
  const probe = async (file: string) =>
    JSON.parse(
      await run(
        join(bin, 'ffprobe.exe'),
        ['-v', 'error', '-show_entries', 'format=duration:stream=index,codec_type', '-of', 'json', file],
        signal,
      ),
    )
  const ffmpeg = (...args: string[]) =>
    run(join(bin, 'ffmpeg.exe'), ['-nostdin', '-v', 'error', ...args], signal)
  try {
    const tracks: Record<string, string> = {}
    const inputs: string[] = []
    const files = await streams(row.folder)
    for (const [index, source] of files.entries()) {
      progress(
        '检查音视频轨道 ' + (index + 1) + '/' + files.length,
        5 + Math.round((index / files.length) * 40),
      )
      const handle = await fs.open(source, 'r')
      const header = Buffer.alloc(21)
      try {
        await handle.read(header)
      } finally {
        await handle.close()
      }
      let file = source
      if (header.toString('ascii', 0, 9) === '000000000' && header.toString('ascii', 13, 17) === 'ftyp') {
        file = join(temp, index + '.m4s')
        await pipeline(createReadStream(source, { start: 9 }), createWriteStream(file), { signal })
      } else if (header.toString('ascii', 4, 8) !== 'ftyp')
        throw Error('无法识别文件头 ' + basename(source))
      for (const s of (await probe(file)).streams || []) {
        const type = s.codec_type
        if (!['audio', 'video'].includes(type)) continue
        if (tracks[type]) throw Error('发现多条同类音视频轨道')
        if (!inputs.includes(file)) inputs.push(file)
        tracks[type] = inputs.indexOf(file) + ':' + s.index
      }
    }
    if (!tracks.video || !tracks.audio) throw Error('缺少视频轨或音频轨')
    progress('无损封装 MP4', 52)
    await ffmpeg(
      ...inputs.flatMap((i) => ['-i', i]),
      '-map',
      tracks.video,
      '-map',
      tracks.audio,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      '-metadata',
      'title=' + row.title,
      partial,
    )
    progress(verify ? '完整解码校验' : '校验音视频', 78)
    const result = await probe(partial)
    if (
      !(Number(result.format?.duration) > 0) ||
      !['video', 'audio'].every((t) =>
        result.streams.some((s: { codec_type: string }) => s.codec_type === t),
      )
    )
      throw Error('校验失败，音视频或时长异常')
    if (verify) await ffmpeg('-xerror', '-i', partial, '-f', 'null', '-')
    signal.throwIfAborted()
    // Hard link publishes a complete file without replacing a concurrently created target.
    try {
      await fs.link(partial, target)
    } catch (e) {
      if (existsSync(target)) return false
      if (
        !['EPERM', 'ENOTSUP', 'ENOSYS', 'EINVAL', 'EXDEV'].includes((e as NodeJS.ErrnoException).code || '')
      )
        throw e
      await fs.copyFile(partial, target, constants.COPYFILE_EXCL)
    }
    return true
  } finally {
    await fs.rm(temp, { force: true, recursive: true, maxRetries: 3 })
  }
}
