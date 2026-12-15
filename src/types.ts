import { z } from 'zod'
export const modeSchema = z.enum(['video', 'up', 'season', 'sub'])
export type Mode = z.infer<typeof modeSchema>
export const pref = z.object({
  cn: z.boolean(),
  text: z.enum(['off', 'each', 'merge']),
  audio: z.boolean(),
  incremental: z.boolean(),
  today: z.boolean(),
  from: z.string(),
  to: z.string(),
})
export type Pref = z.infer<typeof pref>
export const settings = z.object({
  root: z.string().min(1),
  out: z.string().min(1),
  downloads: z.string().min(1),
  verify: z.boolean(),
  prefix: z.boolean(),
  dated: z.boolean(),
  delay: z.number().int().min(0).max(60000),
  theme: z.enum(['light', 'dark', 'system']),
  modes: z.object({ video: pref, up: pref, sub: pref, season: pref }),
})
export type Settings = z.infer<typeof settings>
export function defaults(root: string, out: string, downloads: string): Settings {
  const p: Pref = {
    cn: false,
    text: 'off',
    audio: false,
    incremental: false,
    today: false,
    from: '',
    to: '',
  }
  return {
    root,
    out,
    downloads,
    verify: false,
    prefix: false,
    dated: false,
    delay: 800,
    theme: 'system',
    modes: {
      video: { ...p },
      up: { ...p, incremental: true },
      season: { ...p },
      sub: { ...p, cn: true, text: 'merge', incremental: true, today: true },
    },
  }
}
export const labels = {
  cache: '缓存转换',
  video: '链接批量下载',
  up: 'UP 主下载',
  season: '合集下载',
  sub: '订阅更新',
  add: '添加订阅',
  summary: 'AI 总结',
}
export type Kind = keyof typeof labels
export type Member = { mid: string; name: string; group: string }
export type Cache = {
  folder: string
  title: string
  p?: number
  cid?: string
  bvid?: string
  aid?: string
  size: number
  file: string
  issue?: string
  exists: boolean
}
export type Account = { state: 'checking' | 'valid' | 'invalid' | 'empty' | 'offline'; name?: string }
export type Job = {
  id: string
  kind: Kind
  mid?: string
  period?: string
  group?: string
  title: string
  dir: string
  time: string
  status: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled' | 'skipped'
  message: string
  progress: number
  detail: string[]
  report?: string
  scheduled?: boolean
}
export const provider = z.object({
  baseUrl: z.string().trim().max(512),
  model: z
    .string()
    .trim()
    .max(160)
    .regex(/^[^\r\n]*$/),
})
export type Provider = z.infer<typeof provider>
export const plan = z.object({
  enabled: z.boolean(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  group: z.string().max(120),
  summarize: z.boolean(),
})
export type Plan = z.infer<typeof plan>
export const defaultPlan: Plan = { enabled: false, time: '21:00', group: '*', summarize: false }
export const scopeName = (group: string) => (group === '*' ? '全部订阅' : group || '未分组')
const selection = z.object({
  id: z.string().regex(/^BV[A-Za-z0-9]{10}$/),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
})
export type Selection = z.infer<typeof selection>
export type LibraryItem = Selection & {
  title: string
  creator: string
  day: string
  downloaded: boolean
  chars: number
  folders: string[]
}
export const essentials = { version: '9.1', bytes: 36671021 }
export type ToolStatus =
  | { phase: 'idle' | 'checking' }
  | { phase: 'missing'; message?: string; manual?: boolean }
  | { phase: 'downloading' | 'extracting'; percent: number }
  | { phase: 'ready'; source: 'manual' | 'system' | 'managed'; dir: string; version: string }
export type State = {
  tools: ToolStatus
  config: Settings
  groups: string[]
  members: Member[]
  jobs: Job[]
  account: Account
  notice: string
  provider: Provider
  hasKey: boolean
  plan: Plan
  nextRun: string
  lastRun: string
  preview?: string
  modelTest?: { ok: boolean; message: string }
  library?: LibraryItem[]
}
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.enum(['state', 'scan', 'import', 'logout', 'check']) }),
  z.object({
    type: z.enum(['toolDetect', 'toolPick', 'toolAuto', 'toolInstall', 'toolCancel', 'toolOpen']),
  }),
  z.object({
    type: z.literal('provider'),
    value: provider,
    apiKey: z.string().trim().max(4096).optional(),
  }),
  z.object({ type: z.literal('plan'), value: plan }),
  z.object({ type: z.literal('testModel'), target: provider }),
  z.object({ type: z.literal('cancelTest') }),
  z.object({ type: z.literal('library') }),
  z.object({
    type: z.literal('summarize'),
    selected: z.array(selection).min(1),
    target: provider,
  }),
  z.object({ type: z.literal('report'), id: z.string() }),
  z.object({ type: z.literal('videoSource'), id: z.string().regex(/^BV[A-Za-z0-9]{10}$/) }),
  z.object({ type: z.literal('configure'), config: settings }),
  z.object({ type: z.literal('openFolder'), key: z.enum(['downloads', 'root', 'out']) }),
  z.object({
    type: z.literal('path'),
    key: z.enum(['downloads', 'root', 'out']),
    drop: z.string().optional(),
  }),
  z.object({ type: z.enum(['cancel', 'retry', 'open']), id: z.string() }),
  z.object({ type: z.enum(['create', 'remove', 'unsubscribe']), value: z.string().min(1) }),
  z.object({
    type: z.literal('start'),
    kind: z.enum(['video', 'up', 'season', 'sub', 'cache', 'add']),
    items: z.array(z.string().min(1)).min(1),
    group: z.string().optional(),
    linked: z.boolean().optional(),
  }),
])
export type Action = z.infer<typeof action>
export type Bridge = {
  call: (a: Action) => Promise<State & { rows?: Cache[] }>
  on: (fn: (s: State) => void) => () => void
  filePath: (f: File) => string
}
export function localDay(d = new Date()) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
export function periodLabel(p: Pref, today: string) {
  if (p.today) return today
  if (!p.from && !p.to) return '不限日期'
  if (!p.from) return '截至 ' + p.to
  if (!p.to) return p.from + ' 起'
  return p.from === p.to ? p.from : p.from + ' 至 ' + p.to
}
