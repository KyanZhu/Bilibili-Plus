import { basename, join, extname } from 'node:path'
import { stat, mkdir } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { bccToAss } from './ass.cjs'
import { atomic, read, safe, error } from './files'
import { Api, bv, type Clip, type Page, type Track } from './api'
import { localDay, type Cache, type Pref } from './types'

export type Download = {
  root: string
  summary: string
  clip: Clip
  pref: Pref
  prefix: boolean
  dated: boolean
  creator?: string
  collection?: string
  cache?: Cache
}
type Entry = {
  page: number
  cid: number
  language: string
  jsonPath: string
  assPath: string
  txtPath?: string
}
type PageInfo = Page & { subtitleCount: number; subtitles: Entry[]; reason?: string }
type Meta = {
  version?: number
  bvid: string
  title: string
  pages: PageInfo[]
  downloaded: Entry[]
  audio: { page: number; path: string }[]
  status: string
  needsAuthenticatedSubtitleAccess: boolean
  options?: string
  sizes?: Record<string, number>
}
export interface Records {
  lookup: (path: string) => string | undefined
  record: (path: string, value: string) => void
}
function cn(t: Track) {
  return /(^|-)zh/i.test(t.lan) || /中文|简体|繁体|chinese/i.test(t.lan_doc)
}
const titleName = (s: string) => safe(s).replace(/\s+/g, '_')
const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n'
const signature = (o: Download) =>
  JSON.stringify([o.pref.cn, o.pref.text !== 'off', o.pref.audio, o.prefix])
async function metaAt(dir: string): Promise<Meta | undefined> {
  const raw = await read(join(dir, 'metadata.json'))
  if (!raw) return
  try {
    return JSON.parse(raw)
  } catch {
    return
  }
}
export async function videoDir(o: Download) {
  const { clip, root } = o
  if (o.cache) return root
  const base =
    o.dated && clip.created
      ? localDay(new Date(clip.created * 1000)) + '_' + titleName(clip.title || clip.bvid)
      : bv(clip.bvid)
  const dir = join(root, base)
  const meta = await metaAt(dir)
  if (meta?.bvid && meta.bvid !== clip.bvid) return dir + ' [' + bv(clip.bvid) + ']'
  return dir
}
function trackFiles(m: Meta, dir: string, pref: Pref) {
  const files: string[] = []
  for (const t of m.downloaded) {
    if (pref.cn && !/(^|-)zh/i.test(t.language)) continue
    if (!t.jsonPath || !t.assPath || (pref.text !== 'off' && !t.txtPath)) throw Error('旧版文件缺失')
    for (const f of [t.jsonPath, t.assPath, ...(pref.text === 'off' ? [] : [t.txtPath!])])
      files.push(join(dir, 'subtitles', basename(f)))
  }
  if (pref.audio) for (const a of m.audio || []) files.push(join(dir, 'audio', basename(a.path)))
  return files
}
export async function complete(o: Download, dir: string, db: Records) {
  try {
    const m = await metaAt(dir)
    if (
      !m ||
      m.bvid !== o.clip.bvid ||
      m.needsAuthenticatedSubtitleAccess ||
      !['downloaded', 'audio-downloaded'].includes(m.status) ||
      !m.pages?.length
    )
      return false
    if (m.options && m.options !== signature(o)) return false
    if (!m.version && m.pages.some((p) => !p.subtitleCount && !m.audio?.some((a) => a.page === p.page)))
      return false
    const files = trackFiles(m, dir, o.pref)
    if (!files.length) return false
    const record = db.lookup(dir)
    const sizes: Record<string, number> = {}
    for (const file of files) {
      const f = await stat(file)
      if (!f.isFile() || !f.size || (m.sizes && m.sizes[basename(file)] !== f.size)) return false
      if (!m.version && extname(file) === '.json' && !JSON.parse(await read(file)).body?.length)
        return false
      sizes[basename(file)] = f.size
    }
    const value = JSON.stringify([m.bvid, signature(o), sizes])
    if (record && record !== value) return false
    if (!record) db.record(dir, value)
    return true
  } catch {
    return false
  }
}
export async function appendSummary(file: string, id: string, title: string, text: string[]) {
  if (!text.length || !file) return
  const prev = await read(file)
  if (prev.split(/\r?\n/).some((line) => line.trim() === 'ID: ' + id)) return
  const block = ['标题: ' + title, 'ID: ' + id, '字幕: ' + text.join('\n')].join('\n')
  await atomic(file, prev + (prev ? '\n\n' : '') + block + '\n')
}
export function matchCache(pages: Page[], cache: Cache) {
  const hit = cache.cid
    ? pages.find((p) => String(p.cid) === cache.cid)
    : cache.p
      ? pages.find((p) => p.page === cache.p)
      : pages.length === 1
        ? pages[0]
        : undefined
  if (!hit || (cache.p && hit.page !== cache.p)) throw Error('无法准确匹配分 P，已保留 MP4')
  return [hit]
}
export async function download(
  api: Api,
  o: Download,
  db: Records,
  progress: (msg: string, p: number) => void,
) {
  const { cache, pref, clip } = o
  if (cache && !cache.bvid && !cache.aid) throw Error('缓存缺少 BV/AV 号，已保留 MP4')
  const dir = await videoDir(o)
  if (!cache && pref.incremental && (await complete(o, dir, db))) {
    if (pref.text === 'merge') {
      const m = await metaAt(dir)
      if (m) {
        const texts: string[] = []
        for (const entry of m.downloaded) {
          if (!entry.txtPath || (pref.cn && !/(^|-)zh/i.test(entry.language))) continue
          const content = await read(join(dir, 'subtitles', basename(entry.txtPath)))
          if (content.trim())
            texts.push(
              '[p' +
                String(entry.page).padStart(2, '0') +
                ' · ' +
                entry.language +
                '] ' +
                content.trim().replace(/\s+/g, ' '),
            )
        }
        await appendSummary(o.summary, m.bvid, m.title || clip.title || m.bvid, texts)
      }
    }
    return { skipped: true, message: '文件已完整下载' }
  }
  progress('读取视频信息', 4)
  const value = cache?.bvid || cache?.aid || bv(clip.bvid)
  const info =
    value.startsWith('BV') && (clip.title || (!o.prefix && pref.text !== 'merge'))
      ? {
          bvid: value,
          title: clip.title,
          pages: await api.pages(value),
          owner: undefined,
          pubdate: undefined,
        }
      : await api.info(value)
  const id = bv(info.bvid)
  if (clip.bvid && id !== clip.bvid) throw Error('视频标识不一致')
  if (!info.pages?.length) throw Error('未获取到分 P 信息')
  const pages = cache ? matchCache(info.pages, cache) : info.pages
  const title = info.title || clip.title || id
  const prefix = o.prefix ? titleName(title) + '-' : ''
  const subDir = cache ? dir : join(dir, 'subtitles')
  const m: Meta = {
    version: 1,
    bvid: id,
    title,
    downloaded: [],
    audio: [],
    pages: [],
    needsAuthenticatedSubtitleAccess: false,
    status: 'no-subtitles',
    options: signature(o),
    sizes: {},
  }
  const lines: string[] = [],
    notes: string[] = [],
    failures: string[] = []
  if (!cache) {
    await mkdir(dir, { recursive: true })
    db.record(dir, 'pending')
  }
  for (const [i, page] of pages.entries()) {
    api.signal.throwIfAborted()
    const label = 'p' + String(page.page || i + 1).padStart(2, '0')
    progress('下载 ' + title + ' · ' + label, 10 + Math.round((i / pages.length) * 85))
    const pageInfo: PageInfo = {
      cid: page.cid,
      page: page.page,
      part: page.part,
      subtitles: [],
      subtitleCount: 0,
    }
    m.pages.push(pageInfo)
    try {
      const player = await api.player(id, page.cid)
      const all = player.subtitle?.subtitles || []
      const tracks = all.filter((t) => t.subtitle_url && (!pref.cn || cn(t)))
      if (!tracks.length) {
        if (player.need_login_subtitle) {
          m.needsAuthenticatedSubtitleAccess = true
          throw Error('需要登录，请更新 Cookie')
        }
        if (all.length && (!pref.cn || all.some(cn))) throw Error('字幕链接不可用')
        pageInfo.reason = all.length ? '没有中文字幕' : '没有字幕'
        notes.push(label + ' ' + pageInfo.reason)
        if (!all.length && pref.audio && !cache) {
          const audio = await api.audio(id, page.cid)
          const ext = audio.mimeType?.includes('mp4')
            ? 'm4a'
            : audio.mimeType?.includes('mpeg')
              ? 'mp3'
              : 'm4s'
          const path = join(dir, 'audio', prefix + label + '-audio.' + ext)
          const res = await api.media((audio.baseUrl || audio.base_url)!, id)
          if (!res.body) throw Error('音频内容为空')
          await atomic(path, async (file) => {
            await pipeline(Readable.fromWeb(res.body as any), createWriteStream(file), {
              signal: api.signal,
            })
            if (!(await stat(file)).size) throw Error('音频内容为空')
          })
          m.audio.push({ page: page.page, path })
        }
      }
      const seen = new Set<string>()
      for (const t of tracks) {
        let lang = safe(t.lan || t.lan_doc || 'unknown').slice(0, 35)
        while (seen.has(lang.toLowerCase())) lang += '_'
        seen.add(lang.toLowerCase())
        const name = cache
          ? basename(cache.file, '.mp4') + (tracks.length > 1 ? '.' + lang : '')
          : prefix + label + '-' + lang
        const base = join(subDir, name)
        const bcc = await (await api.media(t.subtitle_url, id)).json()
        if (!Array.isArray(bcc.body) || !bcc.body.length) throw Error('字幕内容为空')
        const entry: Entry = {
          page: page.page,
          cid: page.cid,
          language: lang,
          jsonPath: base + '.json',
          assPath: base + '.ass',
        }
        await atomic(entry.jsonPath, json(bcc))
        await atomic(entry.assPath, bccToAss(bcc))
        if (pref.text !== 'off') {
          entry.txtPath = base + '.txt'
          const text = bcc.body
            .map((s: { content: string }) => String(s.content || '').trim())
            .filter(Boolean)
          await atomic(entry.txtPath, text.join('\n') + '\n')
          lines.push('[' + label + ' · ' + lang + '] ' + text.join(' '))
        }
        m.downloaded.push(entry)
        pageInfo.subtitles.push(entry)
        pageInfo.subtitleCount++
      }
    } catch (e) {
      api.signal.throwIfAborted()
      failures.push(label + ' ' + error(e))
    }
  }
  api.signal.throwIfAborted()
  if (failures.length) throw Error(failures.join('；'))
  if (m.downloaded.length) m.status = 'downloaded'
  else if (m.audio.length) m.status = 'audio-downloaded'
  if (!cache) {
    for (const file of trackFiles(m, dir, pref)) m.sizes![basename(file)] = (await stat(file)).size
    if (pref.text === 'merge') await appendSummary(o.summary, id, title, lines)
    await atomic(
      join(dir, 'metadata.json'),
      json({
        ...m,
        owner: info.owner,
        creator: o.creator || info.owner?.name,
        collection: o.collection,
        publishedAt: clip.created || info.pubdate,
        downloadedAt: new Date().toISOString(),
      }),
    )
    db.record(dir, JSON.stringify([id, signature(o), m.sizes]))
  }
  const counts = [
    m.downloaded.length ? m.downloaded.length + ' 条字幕' : '',
    m.audio.length ? m.audio.length + ' 个音频' : '',
    ...notes,
  ].filter(Boolean)
  return { skipped: false, message: counts.join(' · ') }
}
