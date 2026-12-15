import { useState } from 'react'
import { RefreshCw, Search, Sparkles } from 'lucide-react'
import { B, Modal, Total, type Props } from './controls'
import { scopeName, type LibraryItem } from './types'

type PickerProps = Props & { openSettings: () => void }

export function SummarizeButton(props: PickerProps) {
  const [opened, open] = useState(false)
  const [items, setItems] = useState<LibraryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, warn] = useState('')
  const [sending, setSending] = useState(false)
  const [selected, select] = useState(new Set<string>())
  const [query, search] = useState('')
  const [folder, filter] = useState('')
  const [oldest, sort] = useState(false)
  const [only, showSelected] = useState(false)
  const { s, run, openSettings } = props
  async function refresh() {
    setLoading(true)
    warn('')
    const data = await run({ type: 'library' })
    setLoading(false)
    if (!data?.library) {
      setItems([])
      select(new Set())
      warn('读取失败，请检查设置中的字幕目录，再点击刷新。')
      return
    }
    const updated = data.library
    const saved = new Set(updated.filter(checked).map(key))
    if (!saved.size) showSelected(false)
    if (saved.size !== selected.size) warn('部分字幕已变化或移除，请重新确认勾选。')
    select(saved)
    setItems(updated)
    if (!updated.some((v) => folders(v).includes(folder))) filter('')
  }
  const key = (v: LibraryItem) => v.fingerprint + v.id
  const checked = (v: LibraryItem) => selected.has(key(v))
  function toggle(rows: LibraryItem[], on: boolean) {
    const next = new Set(selected)
    for (const v of rows) {
      if (on) next.add(key(v))
      else next.delete(key(v))
    }
    if (!next.size) showSelected(false)
    select(next)
  }
  const chosen = items.filter(checked)
  const chars = chosen.reduce((n, v) => n + v.chars, 0)
  async function submit() {
    setSending(true)
    const ok = await run({
      type: 'summarize',
      selected: chosen.map(({ id, fingerprint }) => ({ id, fingerprint })),
      target: s.provider,
    })
    setSending(false)
    if (ok) {
      select(new Set())
      open(false)
    } else warn('未能创建总结，请刷新字幕并检查 AI 设置。')
  }
  const groups = new Map(s.members.map((m) => [m.name, m.group]))
  const folders = (v: LibraryItem) => {
    const group = groups.get(v.creator)
    return group === undefined ? v.folders : [...v.folders, scopeName(group)]
  }
  const clearFilters = () => {
    filter('')
    search('')
    showSelected(false)
  }
  const trigger = (
    <B
      size="sm"
      disabled={loading || sending}
      onClick={() => {
        clearFilters()
        open(true)
        void refresh()
      }}
    >
      <Sparkles />
      AI 总结
    </B>
  )
  if (!opened) return trigger
  const options = [...new Set(items.flatMap(folders))].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  const term = query.trim().toLowerCase()
  const visible = items.filter(
    (v) =>
      (!only || checked(v)) &&
      (!folder || folders(v).includes(folder)) &&
      (!term || [v.day, v.title, v.creator, v.id, ...folders(v)].join(' ').toLowerCase().includes(term)),
  )
  const byDay = new Map<string, LibraryItem[]>()
  for (const v of visible) {
    if (!byDay.has(v.day)) byDay.set(v.day, [])
    byDay.get(v.day)!.push(v)
  }
  const days = [...byDay]
  if (oldest) days.reverse()
  return (
    <>
      {trigger}
      <Modal title="AI 总结 · 选择本地字幕" close={() => open(false)}>
        <div className="picker">
          <div className="row">
            <label className="search grow">
              <Search />
              <input
                autoFocus
                type="search"
                placeholder="搜索标题、UP 主、BV 号或日期"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            {options.length > 0 && (
              <select aria-label="筛选分组或合集" value={folder} onChange={(e) => filter(e.target.value)}>
                <option value="">全部来源</option>
                {options.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label="日期排序"
              value={oldest ? 'asc' : 'desc'}
              onChange={(e) => sort(e.target.value === 'asc')}
            >
              <option value="desc">日期从新到旧</option>
              <option value="asc">日期从旧到新</option>
            </select>
            <B
              variant="outline"
              size="icon"
              title="刷新本地字幕"
              disabled={loading || sending}
              onClick={refresh}
            >
              <RefreshCw className={loading ? 'spin' : ''} />
            </B>
          </div>
          <div className="line text-[13px]">
            <label className="row cursor-pointer">
              <Total
                checked={visible.filter(checked).length}
                total={visible.length}
                set={(b) => toggle(visible, b)}
              />
              全选当前列表（{visible.length}）
            </label>
            <div className="row">
              {!!chosen.length && (
                <>
                  <button
                    className="period-link"
                    onClick={() => {
                      clearFilters()
                      showSelected(!only)
                    }}
                  >
                    {only ? '显示全部' : '只看已选'}
                  </button>
                  <button className="period-link" onClick={() => toggle(chosen, false)}>
                    清空选择
                  </button>
                </>
              )}
              <span className="muted">按 BV 号去重</span>
            </div>
          </div>
          <div className="picker-list" key={String(oldest) + folder + query + only}>
            {loading ? (
              <p>正在读取本地字幕…</p>
            ) : !items.length ? (
              <p>字幕目录中还没有可用字幕。支持已下载的视频字幕和已有的 TXT 汇总。</p>
            ) : !visible.length ? (
              <p>
                没有匹配的视频。
                <button className="accent" onClick={clearFilters}>
                  清除筛选
                </button>
              </p>
            ) : (
              days.map(([day, rows]) => (
                <section key={day}>
                  <label className="picker-day row" title="勾选这一天的所有匹配视频">
                    <Total
                      checked={rows.filter(checked).length}
                      total={rows.length}
                      set={(b) => toggle(rows, b)}
                      label={'全选 ' + day}
                    />
                    <strong>{day}</strong>
                    <span className="muted">{rows.length} 个视频</span>
                  </label>
                  {rows.map((v) => (
                    <label key={v.id} className="picker-video row">
                      <input
                        type="checkbox"
                        checked={checked(v)}
                        onChange={(e) => toggle([v], e.target.checked)}
                        aria-label={v.title}
                      />
                      <div className="grow min-w-0">
                        <div className="truncate" title={v.title}>
                          {v.title}
                        </div>
                        <p className="truncate">
                          {v.creator || v.folders[0] || '未知 UP 主'}　·　{v.id}
                          {v.downloaded && '　·　按下载日期'}
                        </p>
                      </div>
                      <span className="muted shrink-0 tabular-nums">{v.chars.toLocaleString()} 字符</span>
                    </label>
                  ))}
                </section>
              ))
            )}
          </div>
          {error && (
            <p className="bad" role="alert">
              {error}
            </p>
          )}
          <div className="line">
            <div className="min-w-0">
              <div className="mb-1">
                {chosen.length ? (
                  <>
                    已选 <strong className="accent">{chosen.length}</strong> 个视频　·　
                    {chars.toLocaleString()} 字符　·　{chosen.length > 1 ? '合并为 1 次请求' : '1 次请求'}
                  </>
                ) : (
                  '可勾选单个视频，也可跨日期合并总结'
                )}
              </div>
              {s.provider.model ? (
                <p className="truncate" title={s.provider.baseUrl + ' · ' + s.provider.model}>
                  仅发送所选字幕和视频信息至 {s.provider.baseUrl} · {s.provider.model}，可能产生费用
                </p>
              ) : (
                <p>选择本地字幕无需重新下载。生成前请先设置 AI 接口和模型。</p>
              )}
            </div>
            {s.provider.model ? (
              <B variant="default" disabled={!chosen.length || loading || sending} onClick={submit}>
                <Sparkles />
                {chosen.length > 1 ? '生成合集总结' : '生成总结'}
              </B>
            ) : (
              <B
                variant="default"
                onClick={() => {
                  open(false)
                  openSettings()
                }}
              >
                前往 AI 设置
              </B>
            )}
          </div>
        </div>
      </Modal>
    </>
  )
}
