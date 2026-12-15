import { createHash } from 'node:crypto'
import { lstat, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { read } from './files'
import { localDay, type LibraryItem, type Selection } from './types'

export type Source = Pick<LibraryItem, 'id' | 'title' | 'creator' | 'day' | 'downloaded'> & { text: string }
const dayPattern = /^\d{4}-\d{2}-\d{2}$/
const videoPattern = /^BV[a-zA-Z0-9]{10}$/
const string = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

export function parseSummary(text: string, day: string) {
  const videos = new Map<string, Source>()
  for (const block of text.replace(/^\uFEFF/, '').split(/\r?\n(?=标题: )/)) {
    const fields = /^标题: ([^\r\n]*)\r?\nID: (BV[a-zA-Z0-9]{10})\r?\n字幕: ([\s\S]+)$/.exec(block.trim())
    if (fields && fields[3].trim())
      videos.set(fields[2], {
        id: fields[2],
        title: fields[1],
        text: fields[3].trim(),
        creator: '',
        day,
        downloaded: false,
      })
  }
  return videos
}

async function json(path: string) {
  try {
    return JSON.parse(await read(path))
  } catch {
    return null
  }
}

// Only use files listed in this video's subtitles directory. Metadata can predate a move.
async function transcript(dir: string, tracks: unknown) {
  if (!Array.isArray(tracks) || !tracks.length) return ''
  const files = new Set(
    (await readdir(dir, { withFileTypes: true }).catch(() => []))
      .filter((f) => f.isFile())
      .map((f) => f.name),
  )
  const pages = new Map<number, string>()
  const rank = (t: { language?: string }) =>
    /^zh/i.test(t?.language || '') ? 0 : /-zh/i.test(t?.language || '') ? 1 : 2
  for (const track of tracks.sort((a, b) => rank(a) - rank(b))) {
    const page = Number(track?.page || 1)
    if (!Number.isInteger(page) || page < 1 || pages.has(page)) continue
    let text = ''
    const txt = basename(string(track?.txtPath))
    const bcc = basename(string(track?.jsonPath))
    if (files.has(txt) && /\.txt$/i.test(txt)) text = (await read(join(dir, txt)).catch(() => '')).trim()
    if (!text && files.has(bcc) && /\.json$/i.test(bcc)) {
      const data = await json(join(dir, bcc))
      if (Array.isArray(data?.body))
        text = data.body
          .map((line: { content?: string }) => string(line?.content))
          .filter(Boolean)
          .join(' ')
    }
    if (text) pages.set(page, text.replace(/\s+/g, ' '))
  }
  return [...pages]
    .sort(([a], [b]) => a - b)
    .map(([p, text]) => (pages.size > 1 ? '[P' + p + '] ' + text : text))
    .join('\n')
}

type RecordEntry = { item: LibraryItem; text: string; score: number }
async function scan(root: string, wanted?: Set<string>, signal?: AbortSignal) {
  const found = new Map<string, RecordEntry>()
  const hints = new Map<string, { creator: string; day: string }>()
  const directories: string[][] = []
  function add(source: Source, score: number, folder: string) {
    const { text, ...info } = source
    const old = found.get(info.id)
    const folders = old?.item.folders || []
    if (folder && !folders.includes(folder)) folders.push(folder)
    if (old && old.score >= score) return
    const fingerprint = createHash('sha256').update(text).digest('hex')
    const item = { ...info, folders, chars: text.length, fingerprint }
    found.set(info.id, { item, score, text: wanted ? text : '' })
  }
  // Restrict traversal to the layouts written by destinations(): bucket/video or 每日订阅/day/UP/video.
  async function visit(parts: string[]) {
    signal?.throwIfAborted()
    const dir = join(root, ...parts)
    const depth = parts.length
    const daily = parts[0] === '每日订阅'
    const files = await readdir(dir, { withFileTypes: true }).catch((e) => {
      if (!depth && e.code !== 'ENOENT') throw e
      return []
    })
    for (const f of files) {
      if (f.isDirectory()) {
        if (daily && depth === 1 && !dayPattern.test(f.name) && f.name !== '日期未知') continue
        if (!depth && (f.name === 'AI 总结' || f.name.startsWith('.'))) continue
        const child = [...parts, f.name]
        if (child.length === (daily ? 4 : 2)) directories.push(child)
        else await visit(child)
      } else if (f.isFile() && (daily ? depth === 2 : depth <= 1)) {
        const match = /^(\d{4}-\d{2}-\d{2})(?:-(.+))?\.txt$/i.exec(f.name)
        if (!match || (daily && match[1] !== parts[1])) continue
        const summaries = parseSummary(await read(join(dir, f.name)).catch(() => ''), match[1])
        for (const video of summaries.values()) {
          if (wanted && !wanted.has(video.id)) continue
          add({ ...video, downloaded: !daily }, daily ? 2 : 1, match[2] || '')
        }
      }
    }
  }
  async function inspect(parts: string[]) {
    signal?.throwIfAborted()
    const daily = parts[0] === '每日订阅'
    const dir = join(root, ...parts)
    const files = await readdir(dir, { withFileTypes: true }).catch(() => [])
    if (!files.some((f) => f.isFile() && f.name === 'metadata.json')) return
    const m = await json(join(dir, 'metadata.json'))
    const id = string(m?.bvid)
    if (!videoPattern.test(id) || (wanted && !wanted.has(id))) return
    const bucket = daily ? parts[2] : parts[0]
    const folder = !daily && !dayPattern.test(bucket) ? bucket : ''
    const dated = /^(\d{4}-\d{2}-\d{2})_/.exec(parts.at(-1)!)?.[1]
    const creator =
      string(m.creator) ||
      string(m.owner?.name) ||
      (daily || (dated && folder && !m.collection) ? bucket : '')
    const published = new Date(Number(m.publishedAt) * 1000)
    const day =
      (m.publishedAt && Number.isFinite(published.getTime()) ? localDay(published) : '') ||
      dated ||
      (daily && dayPattern.test(parts[1]) ? parts[1] : '')
    const text = files.some((f) => f.isDirectory() && f.name === 'subtitles')
      ? await transcript(join(dir, 'subtitles'), m.downloaded)
      : ''
    const saved = new Date(m.downloadedAt)
    const fallback =
      day ||
      (dayPattern.test(bucket)
        ? bucket
        : Number.isFinite(saved.getTime())
          ? localDay(saved)
          : await lstat(join(dir, 'metadata.json')).then(
              (f) => localDay(f.mtime),
              () => '',
            ))
    return {
      video: { id, title: string(m.title) || id, creator, day: fallback, downloaded: !day, text },
      score: day ? (daily ? 5 : 4) : 3,
      folder: string(m.collection) || folder,
    }
  }
  await visit([])
  // Limit parallel file reads and apply results in directory order so duplicate BVs stay deterministic.
  const batchSize = 12
  for (let i = 0; i < directories.length; i += batchSize) {
    const batch = await Promise.all(directories.slice(i, i + batchSize).map(inspect))
    for (const row of batch) {
      if (!row) continue
      const { video, score, folder } = row
      const prior = hints.get(video.id)
      hints.set(video.id, {
        creator: video.creator || prior?.creator || '',
        day: (!video.downloaded && video.day) || prior?.day || '',
      })
      if (video.text && video.day) add(video, score, folder)
    }
  }
  for (const { item, score } of found.values()) {
    const hint = hints.get(item.id)
    if (!item.creator && hint?.creator) item.creator = hint.creator
    if (score <= 3 && hint?.day) {
      item.day = hint.day
      item.downloaded = false
    }
  }
  return found
}

export async function listLibrary(root: string) {
  const records = await scan(root)
  return [...records.values()]
    .map((v) => v.item)
    .sort((a, b) => b.day.localeCompare(a.day) || a.title.localeCompare(b.title, 'zh-CN'))
}

export async function selectedSources(
  root: string,
  selected: Selection[],
  signal: AbortSignal,
): Promise<Source[]> {
  const ids = new Set(selected.map((v) => v.id))
  if (!ids.size || ids.size !== selected.length) throw Error('请重新勾选本地字幕')
  const records = await scan(root, ids, signal)
  return selected.map(({ id, fingerprint }) => {
    const row = records.get(id)
    if (!row || row.item.fingerprint !== fingerprint)
      throw Error(id + ' 的字幕已移动或发生变化，请刷新后重新勾选')
    const { title, creator, day, downloaded } = row.item
    return { id, title, creator, day, downloaded, text: row.text }
  })
}
