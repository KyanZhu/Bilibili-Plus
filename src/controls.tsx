import { useEffect, useRef, type ReactNode } from 'react'
import { FolderOpen, FolderSearch, X, CalendarDays, Check } from 'lucide-react'
import { Button as B } from './components/ui/button'
import { type Action, type Mode, type Settings, type State, type Cache, type Pref } from './types'
export type Run = (a: Action) => Promise<(State & { rows?: Cache[] }) | undefined>
export type Props = { s: State; run: Run }
export function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="p-6 grid gap-5">
        <div className="line">
          <h2>{title}</h2>
          <B size="icon" variant="ghost" onClick={close} aria-label="关闭">
            <X />
          </B>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Toggle({
  label,
  value,
  set,
}: {
  label: string
  value: boolean
  set: (b: boolean) => void
}) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={value} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  )
}
export function Path({ s, run, field }: { field: 'downloads' | 'out' | 'root' } & Props) {
  const value = s.config[field]
  const label = { downloads: '字幕目录', root: '缓存目录', out: '输出目录' }[field]
  return (
    <div
      className="path"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        const f = e.dataTransfer.files[0]
        if (f) void run({ type: 'path', key: field, drop: window.desktop.filePath(f) })
      }}
    >
      <span>{label}</span>
      <div className="truncate" title={value}>
        {value}
      </div>
      <B size="sm" onClick={() => run({ type: 'path', key: field })}>
        <FolderSearch />
        浏览
      </B>
      <B
        size="sm"
        title={'打开' + label}
        aria-label={'打开' + label}
        onClick={() => run({ type: 'openFolder', key: field })}
      >
        <FolderOpen />
        打开
      </B>
    </div>
  )
}
export function configure({ s, run }: Props, patch: Partial<Settings>) {
  return run({ type: 'configure', config: { ...s.config, ...patch } })
}
export function Preferences({ mode, ...props }: Props & { mode: Mode }) {
  const { modes } = props.s.config,
    p = modes[mode]
  const set = (patch: Partial<Pref>) =>
    configure(props, { modes: { ...modes, [mode]: { ...p, ...patch } } })
  return (
    <div className="options grid gap-4">
      <div className="flex items-center flex-wrap gap-x-6 gap-y-3">
        <Toggle label="仅中文字幕" value={p.cn} set={(cn) => set({ cn })} />
        <label className="inline-flex items-center gap-2">
          纯文本
          <select value={p.text} onChange={(e) => set({ text: e.target.value as Pref['text'] })}>
            <option value="off">不生成</option>
            <option value="each">逐条生成</option>
            <option value="merge">逐条生成并汇总</option>
          </select>
        </label>
      </div>
      <div className="flex items-center gap-6 flex-wrap">
        <Toggle label="无字幕时下载音频" value={p.audio} set={(audio) => set({ audio })} />
        {['up', 'sub'].includes(mode) && (
          <Toggle label="增量下载" value={p.incremental} set={(incremental) => set({ incremental })} />
        )}
      </div>
    </div>
  )
}
export function DateFilter({ mode, ...props }: Props & { mode: Mode }) {
  const { modes } = props.s.config,
    p = modes[mode]
  const set = (patch: Partial<Pref>) =>
    configure(props, { modes: { ...modes, [mode]: { ...p, ...patch } } })
  const range = p.today ? 'today' : p.from || p.to ? 'range' : 'any'
  return (
    <div className="date-filter flex items-center gap-2 flex-wrap">
      <CalendarDays className="muted" />
      发布日期
      <select
        aria-label="发布日期"
        value={range}
        onChange={(e) => {
          const val = e.target.value
          const d = new Date()
          const day =
            d.getFullYear() +
            '-' +
            String(d.getMonth() + 1).padStart(2, '0') +
            '-' +
            String(d.getDate()).padStart(2, '0')
          void set({
            today: val === 'today',
            from: val === 'range' ? day : '',
            to: val === 'range' ? day : '',
          })
        }}
      >
        <option value="today">今天</option>
        <option value="any">不限日期</option>
        <option value="range">自定义</option>
      </select>
      {range === 'range' && (
        <div className="date-pair">
          <input
            aria-label="起始日期"
            type="date"
            value={p.from}
            onChange={(e) => set({ from: e.target.value })}
          />
          至
          <input
            aria-label="结束日期"
            type="date"
            value={p.to}
            onChange={(e) => set({ to: e.target.value })}
          />
        </div>
      )}
    </div>
  )
}
export function PreferenceDialog({ close, ...props }: Props & { close: () => void }) {
  return (
    <Modal title="每日订阅选项" close={close}>
      <DateFilter {...props} mode="sub" />
      <p>含起止两天，按发布日期分目录保存，汇总时每天一份 TXT。</p>
      <Preferences {...props} mode="sub" />
      <div className="flex justify-end">
        <B variant="default" onClick={close}>
          <Check />
          完成
        </B>
      </div>
    </Modal>
  )
}
export function Empty({
  icon,
  title,
  note,
  children,
}: {
  icon: ReactNode
  title: string
  note?: string
  children?: ReactNode
}) {
  return (
    <div className="empty">
      <div className="symbol">{icon}</div>
      <strong>{title}</strong>
      {note && <p>{note}</p>}
      {children}
    </div>
  )
}
export function Total({
  checked,
  total,
  set,
  label = '全选',
}: {
  checked: number
  total: number
  set: (b: boolean) => void
  label?: string
}) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      disabled={!total}
      ref={(el) => {
        if (el) el.indeterminate = checked > 0 && checked < total
      }}
      checked={!!total && checked === total}
      onChange={(e) => set(e.target.checked)}
    />
  )
}
export { B }
