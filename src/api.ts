import { setTimeout as wait } from 'node:timers/promises'
import { createWbiSigner, extractWbiKeyPart } from './wbi.cjs'
import { localDay, type Member, type Pref } from './types'
export type Clip = { bvid: string; title: string; created?: number }
export function publicationDay(clip: Clip) {
  return clip.created ? localDay(new Date(clip.created * 1000)) : ''
}
export type Page = { page: number; cid: number; part?: string }
export type Track = { lan: string; lan_doc: string; subtitle_url: string }
export type Player = { need_login_subtitle?: boolean; subtitle?: { subtitles: Track[] } }
export type Video = Clip & { pages: Page[]; owner?: { name: string }; pubdate?: number }
export type Audio = { baseUrl?: string; base_url?: string; mimeType?: string; bandwidth: number }
export function parseCookie(raw: string) {
  const rows = raw
    .trim()
    .split(/\r?\n/)
    .map((s) => s.trim().replace(/^#HttpOnly_/, ''))
    .filter((s) => s && !s.startsWith('#'))
  const netscape = rows.some((s) => s.includes('\t'))
  const pairs = netscape
    ? rows.flatMap((s) => {
        const [domain, , , , , key, value] = s.split('\t')
        return /(^|\.)bilibili\.com$/i.test(domain) && key && value ? [key + '=' + value] : []
      })
    : rows.flatMap((s) => s.replace(/^cookie:\s*/i, '').split(';'))
  const clean = pairs.map((p) => p.trim()).filter((p) => /^[\w.-]+=[\x21-\x3a\x3c-\x7e]*$/.test(p))
  if (!clean.some((p) => /^SESSDATA=.+/.test(p)))
    throw Error('剪贴板中未找到有效的 B 站 Cookie（缺少 SESSDATA）')
  return clean.join('; ')
}
export function bv(input: string) {
  const id = input.match(/BV[a-zA-Z0-9]{10}/)?.[0]
  if (!id) throw Error('请输入含 BV 号的视频链接或 BV 号')
  return id
}
export function mediaURL(raw: string) {
  const url = new URL(raw.startsWith('//') ? 'https:' + raw : raw)
  if (
    !/(^|\.)(bilibili\.com|bilivideo\.(com|cn)|hdslb\.com|akamaized\.net)$/.test(url.hostname) ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port
  )
    throw Error('媒体链接异常')
  url.protocol = 'https:'
  return url
}
export class Api {
  private signer?: ReturnType<typeof createWbiSigner>
  constructor(
    private cookie: string,
    readonly signal: AbortSignal,
    readonly delay = 800,
    private request = globalThis.fetch,
  ) {}
  async pause() {
    await wait(this.delay, undefined, { signal: this.signal })
  }
  private async response(url: URL, ref: string, media = false) {
    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
      Referer: ref,
      'Accept-Language': 'zh-CN,zh;q=0.9',
    }
    if (!media && this.cookie) headers.Cookie = this.cookie
    for (let attempt = 0; ; attempt++) {
      this.signal.throwIfAborted()
      let response: Response
      try {
        response = await this.request(url, {
          headers,
          signal: AbortSignal.any([this.signal, AbortSignal.timeout(media ? 300000 : 18000)]),
          redirect: 'error',
        })
      } catch {
        this.signal.throwIfAborted()
        if (attempt >= 1) throw Error('网络请求失败，请检查连接后重试')
        await this.pause()
        continue
      }
      if (response.ok) return response
      await response.body?.cancel()
      if (response.status >= 500 && attempt === 0) {
        await this.pause()
        continue
      }
      if ([412, 429].includes(response.status))
        throw Error('B 站限制访问（HTTP ' + response.status + '），请稍后重试')
      throw Error('网络请求失败 HTTP ' + response.status)
    }
  }
  private async get(
    path: string,
    params: Record<string, unknown> = {},
    ref = 'https://www.bilibili.com/',
    signed = false,
  ) {
    if (signed) {
      if (!this.signer) {
        const { wbi_img } = await this.nav()
        if (!wbi_img?.img_url || !wbi_img?.sub_url) throw Error('无法获取 B 站签名参数')
        this.signer = createWbiSigner({
          imgKey: extractWbiKeyPart(wbi_img.img_url),
          subKey: extractWbiKeyPart(wbi_img.sub_url),
        })
      }
      params = this.signer.sign(params)
    }
    const url = new URL('https://api.bilibili.com/x/' + path)
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v))
    const res = await this.response(url, ref)
    const { code, data, message } = await res.json()
    if (path === 'web-interface/nav' && code === -101) return { ...data, isLogin: false }
    if (code === -101) throw Error('需要登录，请更新 Cookie')
    if (code === -352) throw Error('B 站风控校验失败（-352），请检查登录状态，稍后在任务中心重试')
    if (code !== 0 || !data)
      throw Error('B 站接口 ' + code + ' ' + String(message || '返回异常').slice(0, 100))
    return data
  }
  nav() {
    return this.get('web-interface/nav')
  }
  async pages(bvid: string): Promise<Page[]> {
    return this.get('player/pagelist', { bvid }, 'https://www.bilibili.com/video/' + bvid)
  }
  info(id: string): Promise<Video> {
    return this.get('web-interface/view', id.startsWith('BV') ? { bvid: bv(id) } : { aid: id })
  }
  player(bvid: string, cid: number): Promise<Player> {
    return this.get('player/wbi/v2', { bvid, cid }, 'https://www.bilibili.com/video/' + bvid, true)
  }
  async media(url: string, id: string) {
    return this.response(mediaURL(url), 'https://www.bilibili.com/video/' + id, true)
  }
  async audio(bvid: string, cid: number) {
    const play = await this.get(
      'player/playurl',
      { bvid, cid, fnval: 4048, fourk: 1 },
      'https://www.bilibili.com/video/' + bvid,
    )
    const best = (play.dash?.audio as Audio[] | undefined)
      ?.filter((a) => a.baseUrl || a.base_url)
      .sort((a, b) => b.bandwidth - a.bandwidth)[0]
    if (!best) throw Error('没有可用音频')
    return best
  }
  async resolve(input: string, group = ''): Promise<Member> {
    const mid = input.match(/space\.bilibili\.com\/(\d+)/)?.[1] || input.match(/^\d+$/)?.[0]
    if (mid) {
      const info = await this.get('space/wbi/acc/info', { mid }, 'https://space.bilibili.com/' + mid, true)
      return { mid, name: info.name || mid, group }
    }
    const { result = [] } = await this.get('web-interface/search/type', {
      search_type: 'bili_user',
      keyword: input,
      page: 1,
    })
    const user = result.find((u: { uname: string }) => u.uname === input) || result[0]
    if (!user?.mid) throw Error('未找到 UP 主，可尝试使用 UID')
    return { mid: String(user.mid), name: user.uname, group }
  }
  async list(input: string | Member, season: boolean, pref: Pref, progress: (msg: string) => void) {
    const pair =
      typeof input === 'string' &&
      (input.match(/space\.bilibili\.com\/(\d+)\/lists\/(\d+)/) || input.match(/^(\d+)[,，\s]+(\d+)$/))
    if (season && !pair) throw Error('请输入合集链接或 UID,合集ID')
    const up =
      season && pair
        ? { mid: pair[1], name: pair[2] }
        : typeof input === 'string'
          ? await this.resolve(input)
          : input
    const mid = up.mid
    const clips = new Map<string, Clip>()
    const size = season ? 100 : 20
    let name = up.name
    for (let page = 1; ; page++) {
      progress('读取 ' + name + ' · 第 ' + page + ' 页')
      const ref = 'https://space.bilibili.com/' + mid
      const data =
        season && pair
          ? await this.get(
              'polymer/web-space/seasons_archives_list',
              { mid, season_id: pair[2], sort_reverse: 'false', page_num: page, page_size: size },
              ref + '/lists/' + pair[2] + '?type=season',
            )
          : await this.get(
              'space/wbi/arc/search',
              { mid, pn: page, ps: size, order: 'pubdate' },
              ref + '/video',
              true,
            )
      const records = season ? data.archives : data.list?.vlist
      if (!Array.isArray(records)) throw Error('视频列表不可用')
      if (season) name = data.meta?.title || data.meta?.name || name
      const total = season ? data.page?.total || data.meta?.total : data.page?.count
      const before = clips.size
      for (const v of records)
        if (v.bvid)
          clips.set(bv(v.bvid), {
            bvid: v.bvid,
            title: v.title,
            created: v.pubdate || v.created || v.ctime,
          })
      if (
        !season &&
        pref.from &&
        records.length &&
        records.every((v) => {
          const created = v.pubdate || v.created || v.ctime
          return created && localDay(new Date(created * 1000)) < pref.from
        })
      )
        break
      if (records.length < size || page * size >= total) break
      if (before === clips.size) throw Error('分页列表重复，请稍后重试')
      await this.pause()
    }
    return {
      name,
      videos: [...clips.values()].filter((v) => {
        const day = publicationDay(v)
        return day
          ? (!pref.from || day >= pref.from) && (!pref.to || day <= pref.to)
          : !pref.from && !pref.to
      }),
    }
  }
}
