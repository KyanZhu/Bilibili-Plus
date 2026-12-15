import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { existsSync, statSync } from 'node:fs'
import { dailyFile, generateReport, reportFolder } from './reports'
import { Api, bv, publicationDay, type Clip } from './api'
import { convert } from './cache'
import { download, type Download } from './download'
import { safe, error } from './files'
import {
  periodLabel,
  type Member,
  type Cache,
  type Settings,
  type Kind,
  type Job,
  type Pref,
  type Provider,
  type Selection,
} from './types'
import type { Store } from './store'

export type Spec = {
  kind: Kind
  input: string
  member?: Member
  cache?: Cache
  linked?: boolean
  group?: string
  config: Settings
  date: string
  failed?: Download[]
  subtitleOnly?: boolean
  target?: Provider
  selected?: Selection[]
  scheduled?: boolean
  previousBytes?: number
}
export function destinations(s: Spec, name = '', clip?: Clip) {
  const {
    date,
    group,
    kind,
    config: { downloads, out },
  } = s
  let root = downloads,
    summary = join(root, date + '.txt')
  if (kind === 'cache') return { root: out, summary: '' }
  if (kind === 'video') root = join(downloads, date)
  if (kind === 'up') root = join(downloads, safe(name))
  if (kind === 'season') {
    root = join(downloads, safe(name))
    summary = join(root, date + '-' + safe(name) + '.txt')
  }
  if (kind === 'sub') {
    const published = clip ? publicationDay(clip) || '日期未知' : date
    const day = join(downloads, '每日订阅', published)
    root = join(day, safe(name))
    summary = dailyFile(downloads, published, group ?? '*')
  }
  return { root, summary }
}
function options(s: Spec): Pref {
  const p =
    s.config.modes[s.kind === 'cache' || s.kind === 'add' || s.kind === 'summary' ? 'video' : s.kind]
  return p.today ? { ...p, from: s.date, to: s.date } : p
}
export class Queue {
  jobs: Job[]
  private active?: { job: Job; controller: AbortController }
  private timer?: NodeJS.Timeout
  constructor(
    private store: Store,
    private bin: string | (() => Promise<string>),
    private cookie: () => string,
    private change: () => void,
    private makeApi = (c: string, signal: AbortSignal, d: number) => new Api(c, signal, d),
    private keyFor: (target: Provider) => string = () => {
      throw Error('未配置 AI 服务')
    },
    private reportRequest: typeof fetch = fetch,
  ) {
    this.jobs = store.history()
  }
  get busy() {
    return this.jobs.some((j) => ['running', 'waiting'].includes(j.status))
  }
  submit(s: Spec) {
    this.enqueue([s])
  }
  enqueue(batch: Spec[], commit?: () => void) {
    const jobs = batch.map((s) => this.createJob(s))
    this.store.transaction(() => {
      batch.forEach((s, i) => this.store.add(jobs[i], s))
      commit?.()
    })
    this.jobs.unshift(...jobs.reverse())
    if (jobs.length) this.schedule(0)
    this.change()
  }
  private createJob(s: Spec): Job {
    const { kind, input, member, cache, config } = s
    const p = options(s)
    if (kind !== 'summary' && p.from && p.to && p.from > p.to) throw Error('开始日期不能晚于结束日期')
    const title = member?.name || cache?.title || input
    const job: Job = {
      kind,
      title,
      mid: member?.mid,
      period: kind === 'sub' ? periodLabel(p, s.date) : kind === 'summary' ? s.date : undefined,
      scheduled: s.scheduled,
      group: s.group,
      id: randomUUID(),
      dir: kind === 'add' ? '' : cache ? config.out : config.downloads,
      status: 'waiting',
      time: new Date().toISOString(),
      progress: 0,
      message: '等待执行',
      detail: [],
    }
    return job
  }
  private schedule(delay: number) {
    if (this.active || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.next()
    }, delay)
  }
  cancel(id: string) {
    const job = this.jobs.find((j) => j.id === id)
    if (!job) return
    if (job === this.active?.job) this.active.controller.abort()
    else if (job.status === 'waiting') {
      job.status = 'cancelled'
      job.message = '已取消'
      this.store.update(job)
    }
    this.change()
  }
  cancelScheduledReports() {
    for (const job of this.jobs) {
      if (job.kind === 'summary' && job.scheduled && ['waiting', 'running'].includes(job.status))
        this.cancel(job.id)
    }
  }
  retry(id: string) {
    const job = this.jobs.find((j) => j.id === id)
    if (!job || !['cancelled', 'failed'].includes(job.status)) throw Error('任务不可重试')
    const s: Spec = this.store.spec(id)
    if (s) this.submit({ ...s, scheduled: false, previousBytes: undefined })
  }
  async next() {
    if (this.active) return
    const job = this.jobs.findLast((j) => j.status === 'waiting')
    if (!job) return
    const s: Spec = this.store.spec(job.id)
    const controller = new AbortController()
    this.active = { job, controller }
    job.status = 'running'
    job.message = '准备中'
    this.store.update(job)
    this.change()
    try {
      const result = await this.execute(job, s, controller.signal)
      job.status = result.skipped ? 'skipped' : 'done'
      job.message = result.message
      job.progress = 100
    } catch (e) {
      job.status = controller.signal.aborted ? 'cancelled' : 'failed'
      job.message = controller.signal.aborted ? '已取消' : error(e)
    } finally {
      this.store.finish(job, s)
      this.active = undefined
      this.change()
      if (this.busy)
        this.schedule((s.kind === 'cache' && !s.linked) || controller.signal.aborted ? 0 : s.config.delay)
    }
  }
  private async execute(job: Job, s: Spec, signal: AbortSignal) {
    const { config: c, kind, input, cache } = s
    const pref = options(s)
    const progress = (message: string, p: number) => {
      job.message = message
      job.progress = p
      this.change()
    }
    if (kind === 'summary') {
      const group = s.group ?? '*'
      const file = dailyFile(c.downloads, s.date, group)
      job.dir = s.selected ? reportFolder(c.downloads) : dirname(file)
      if (
        s.scheduled &&
        s.previousBytes !== undefined &&
        (statSync(file, { throwIfNoEntry: false })?.size || 0) === s.previousBytes
      ) {
        return { skipped: true, message: '本次没有新增字幕，已跳过 AI 总结' }
      }
      if (!s.target) throw Error('未配置 AI 服务')
      const result = await generateReport(
        { downloads: c.downloads, date: s.date, group, target: s.target, selected: s.selected },
        this.keyFor(s.target),
        signal,
        progress,
        this.reportRequest,
      )
      job.report = result.report
      return result
    }
    const api = this.makeApi(this.cookie(), signal, c.delay)
    if (kind === 'add') {
      progress('查找 UP 主', 25)
      const member = await api.resolve(input, s.group)
      api.signal.throwIfAborted()
      this.store.save(member)
      return { message: '已添加 ' + member.name, skipped: false }
    }
    if (cache) {
      if (!s.subtitleOnly || !existsSync(join(c.out, cache.file))) {
        const bin = typeof this.bin === 'string' ? this.bin : await this.bin()
        const created = await convert(cache, c.out, bin, c.verify, api.signal, progress)
        if (!created) return { skipped: true, message: 'MP4 已存在，已跳过' }
        if (!s.linked) return { skipped: false, message: '已转换 · ' + cache.file }
        s.subtitleOnly = true
        job.detail.push('MP4 已生成 · ' + cache.file)
      }
      const result = await download(
        api,
        {
          ...destinations(s),
          clip: { bvid: cache.bvid || '', title: cache.title },
          cache,
          pref,
          prefix: false,
          dated: false,
        },
        this.store,
        (msg, p) => progress(msg, 80 + p / 5),
      )
      return { ...result, message: '已转换 · ' + result.message }
    }
    let list: Download[]
    const nameForRetry = s.member?.name || job.title
    if (s.failed?.length) {
      list = s.failed.map((item) =>
        kind === 'sub' ? { ...item, ...destinations(s, nameForRetry, item.clip) } : item,
      )
    } else {
      let videos: Clip[],
        name = ''
      if (kind === 'video') videos = [{ bvid: bv(input), title: '' }]
      else {
        const found = await api.list(s.member || input, kind === 'season', pref, (msg) => progress(msg, 3))
        videos = found.videos
        name = found.name
        job.title = name
      }
      list = videos.map((clip) => ({
        ...destinations(s, name, clip),
        clip,
        pref,
        prefix: c.prefix,
        creator: kind === 'up' || kind === 'sub' ? name : undefined,
        collection: kind === 'season' ? name : undefined,
        dated: c.dated && (kind === 'up' || kind === 'sub'),
      }))
    }
    if (!list.length)
      return { skipped: true, message: (job.period ? job.period + ' · ' : '') + '日期范围内没有视频' }
    job.dir = list[0].root
    if (kind === 'sub') {
      const days = new Set(list.map((item) => dirname(item.root)))
      job.dir = days.size === 1 ? dirname(list[0].root) : join(c.downloads, '每日订阅')
    }
    const failed: Download[] = []
    let skipped = 0
    for (const [index, o] of list.entries()) {
      api.signal.throwIfAborted()
      const label =
        (kind === 'sub' ? (publicationDay(o.clip) || '日期未知') + ' · ' : '') +
        (o.clip.title || o.clip.bvid)
      try {
        const result = await download(api, o, this.store, (msg, p) =>
          progress(
            index + 1 + '/' + list.length + ' · ' + msg,
            Math.round((index * 100 + p) / list.length),
          ),
        )
        if (result.skipped) skipped++
        job.detail.push(label + ' · ' + result.message)
        if (!result.skipped && index + 1 < list.length) await api.pause()
      } catch (e) {
        api.signal.throwIfAborted()
        failed.push(o)
        job.detail.push(label + ' · 失败 · ' + error(e))
        if (index + 1 < list.length) await api.pause()
      }
    }
    s.failed = failed
    if (failed.length)
      throw Error(
        list.length === 1
          ? job.detail[0]
          : failed.length + ' / ' + list.length + ' 个视频失败，重试只处理失败项',
      )
    return {
      skipped: skipped === list.length,
      message:
        list.length === 1
          ? job.detail[0]
          : '共 ' + list.length + ' 个视频 · 已处理 ' + (list.length - skipped) + ' · 跳过 ' + skipped,
    }
  }
}
