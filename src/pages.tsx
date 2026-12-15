import { useEffect, useState } from 'react'
import {
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
  FolderPlus,
  UserPlus,
  Download,
  FileVideo,
  FolderOpen,
  Clapperboard,
  Settings2,
  ListVideo,
  ArrowDownToLine,
  CalendarDays,
} from 'lucide-react'
import {
  B,
  Modal,
  Empty,
  Total,
  Path,
  Preferences,
  PreferenceDialog,
  DateFilter,
  Toggle,
  configure,
  type Props,
} from './controls'
import { localDay, periodLabel, type Mode, type Cache, labels } from './types'
import { Jobs, Status } from './tasks'
import { AISettings, ScheduleButton } from './automation'
import { SummarizeButton } from './picker'
import { MediaToolsView } from './media-tools-view'
const split = (v: string) =>
  v
    .split(/[\n\r,，]/)
    .map((s) => s.trim())
    .filter(Boolean)
export function Daily(props: Props & { openSettings: () => void }) {
  const { s, run } = props
  const [group, select] = useState('*'),
    [search, find] = useState(''),
    [omit, exclude] = useState<string[]>([])
  const [dialog, show] = useState(''),
    [input, edit] = useState(''),
    [target, to] = useState(''),
    [victim, remove] = useState('')
  const close = () => {
    show('')
    edit('')
  }
  const list = s.members.filter(
    (m) =>
      (group === '*' || group === m.group) &&
      (m.name + ' ' + m.mid).toLowerCase().includes(search.trim().toLowerCase()),
  )
  const selected = list.filter((m) => !omit.includes(m.mid)).map((m) => m.mid)
  const p = s.config.modes.sub
  const pending = s.jobs.filter(
    (j) => ['sub', 'add'].includes(j.kind) && ['running', 'waiting'].includes(j.status),
  )
  const groups = [...s.groups, '']
  const switchTo = (v: string) => {
    select(v)
    exclude([])
    find('')
  }
  const add = () => {
    to(group === '*' ? '' : group)
    show('add')
  }
  const submit = async () => {
    const ok =
      dialog === 'add'
        ? await run({ type: 'start', kind: 'add', items: split(input), group: target })
        : dialog === 'group'
          ? await run({ type: 'create', value: input.trim() })
          : dialog === 'delete'
            ? await run({ type: 'remove', value: group })
            : await run({ type: 'unsubscribe', value: victim })
    if (ok) {
      if (dialog === 'delete') switchTo('*')
      if (dialog === 'group') switchTo(input.trim())
      close()
    }
  }
  const today = localDay()
  const period = periodLabel(p, today)
  const singleDay = p.today ? today : p.from && p.from === p.to ? p.from : ''
  const groupSuffix = group === '*' ? '' : '-' + (group || '未分组')
  return (
    <>
      <header>
        <div>
          <h1>每日订阅</h1>
          <p className="flex items-center gap-2">
            <button
              type="button"
              className="period-link"
              onClick={() => show('options')}
              title="更改发布日期"
            >
              <CalendarDays />
              发布日期　{period}
            </button>
            <span>·　共 {s.members.length} 位 UP 主</span>
          </p>
        </div>
        <div className="row">
          <B onClick={() => show('group')}>
            <FolderPlus />
            新建分组
          </B>
          <B onClick={add}>
            <UserPlus />
            添加订阅
          </B>
        </div>
      </header>
      <div className="panel flex flex-col grow min-h-[410px]">
        <div className="line tools">
          <div className="flex items-center gap-2 min-w-0">
            <select
              aria-label="订阅分组"
              className="groupselect"
              value={group}
              onChange={(e) => switchTo(e.target.value)}
            >
              <option value="*">全部订阅</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g || '未分组'}
                </option>
              ))}
            </select>
            {group && group !== '*' && (
              <B size="icon" title="删除分组" variant="ghost" onClick={() => show('delete')}>
                <Trash2 />
              </B>
            )}
          </div>
          <div className="row daily-tools">
            <ScheduleButton {...props} />
            <SummarizeButton {...props} />
            <label className="search">
              <Search />
              <input placeholder="搜索 UP 主或 UID" value={search} onChange={(e) => find(e.target.value)} />
            </label>
          </div>
        </div>
        <div className="scroll grow basis-0 min-h-44">
          <table>
            <thead>
              <tr>
                <th>
                  <Total
                    checked={selected.length}
                    total={list.length}
                    set={(v) => exclude(v ? [] : list.map((m) => m.mid))}
                  />
                </th>
                <th>UP 主</th>
                <th>UID</th>
                <th>所属分组</th>
                <th>更新状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {list.map((m) => {
                const job = s.jobs.find(
                  (j) =>
                    j.kind === 'sub' &&
                    j.mid === m.mid &&
                    j.period === period &&
                    j.group === (group === '*' ? undefined : group),
                )
                return (
                  <tr key={m.mid}>
                    <td>
                      <input
                        aria-label={m.name}
                        type="checkbox"
                        checked={!omit.includes(m.mid)}
                        onChange={(e) =>
                          exclude(e.target.checked ? omit.filter((v) => v !== m.mid) : [...omit, m.mid])
                        }
                      />
                    </td>
                    <td>
                      <div className="flex items-center gap-3">
                        <span className={'avatar a' + (Number(m.mid.slice(-1)) % 5)}>
                          {Array.from(m.name)[0]}
                        </span>
                        <b className="truncate max-w-[190px]" title={m.name}>
                          {m.name}
                        </b>
                      </div>
                    </td>
                    <td className="muted">{m.mid}</td>
                    <td>
                      <span className="chip">{m.group || '未分组'}</span>
                    </td>
                    <td>{job ? <Status job={job} /> : <span className="muted">未更新</span>}</td>
                    <td>
                      <B
                        variant="ghost"
                        size="icon"
                        title="取消订阅"
                        onClick={() => {
                          remove(m.mid)
                          show('unsub')
                        }}
                      >
                        <Trash2 />
                      </B>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!list.length && (
            <Empty
              icon={<Users />}
              title={search ? '没有匹配的 UP 主' : '还没有订阅'}
              note={search ? '试试其他名称或 UID' : '添加常看的 UP 主，一次下载当天的视频字幕。'}
            >
              {!search && (
                <B onClick={add} size="sm">
                  <Plus />
                  添加订阅
                </B>
              )}
            </Empty>
          )}
        </div>
        <div className="foot">
          <div className="line">
            <div className="flex items-center gap-3">
              <span>
                已选 <b className="accent">{selected.length}</b> 位
              </span>
              <i />
              <span className="muted">
                {p.today ? '今天' : p.from || p.to ? '按发布日期' : '不限日期'}
                {p.cn ? ' · 仅中文' : ''}
                {p.text === 'merge' ? ' · 汇总 TXT' : ''}
                {p.incremental ? ' · 增量' : ''}
              </span>
            </div>
            <div className="row">
              <B onClick={() => show('options')}>
                <Settings2 />
                下载选项
              </B>
              <B
                variant="default"
                disabled={!selected.length || pending.length > 0}
                onClick={() =>
                  run({
                    type: 'start',
                    kind: 'sub',
                    items: selected,
                    group: group === '*' ? undefined : group,
                  })
                }
              >
                {pending.length || p.today ? (
                  <RefreshCw className={pending.length ? 'spin' : ''} />
                ) : (
                  <Download />
                )}
                {pending.length
                  ? '更新中'
                  : p.today
                    ? '更新订阅'
                    : p.from || p.to
                      ? '按日期下载'
                      : '下载全部'}
              </B>
            </div>
          </div>
          <div className="caption truncate" title={s.config.downloads}>
            <FolderOpen />
            每日订阅 / {singleDay || '发布日期'} /{' '}
            {p.text === 'merge'
              ? (singleDay || '发布日期') + groupSuffix + '.txt' + (singleDay ? '' : '　·　按天汇总')
              : 'UP 主名称'}
          </div>
        </div>
      </div>
      {s.jobs.some((j) => ['sub', 'add', 'summary'].includes(j.kind)) && (
        <Jobs {...props} kinds={['sub', 'add', 'summary']} compact />
      )}
      {dialog === 'options' ? (
        <PreferenceDialog {...props} close={close} />
      ) : (
        dialog && (
          <Modal
            close={close}
            title={
              (
                { add: '添加订阅', group: '新建分组', delete: '删除分组', unsub: '取消订阅' } as Record<
                  string,
                  string
                >
              )[dialog]
            }
          >
            {dialog === 'add' ? (
              <>
                <textarea
                  autoFocus
                  rows={5}
                  value={input}
                  onChange={(e) => edit(e.target.value)}
                  placeholder="每行输入一个 UP 主名称、UID 或空间链接"
                />
                <label>
                  分组　
                  <select value={target} onChange={(e) => to(e.target.value)}>
                    {groups.map((g) => (
                      <option key={g} value={g}>
                        {g || '未分组'}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : dialog === 'group' ? (
              <input
                autoFocus
                value={input}
                onChange={(e) => edit(e.target.value)}
                placeholder="分组名称"
              />
            ) : (
              <p>
                {dialog === 'delete'
                  ? '删除「' + group + '」后，成员会移至未分组。'
                  : '确认取消订阅「' +
                    s.members.find((m) => m.mid === victim)?.name +
                    '」？已下载的文件会保留。'}
              </p>
            )}
            <div className="row justify-end">
              <B onClick={close}>取消</B>
              <B
                variant={['unsub', 'delete'].includes(dialog) ? 'danger' : 'default'}
                disabled={['add', 'group'].includes(dialog) && !input.trim()}
                onClick={submit}
              >
                确认
              </B>
            </div>
          </Modal>
        )
      )}
    </>
  )
}
export function Downloads(props: Props & { openSettings: () => void }) {
  const { run, s } = props
  const [mode, select] = useState<Exclude<Mode, 'sub'>>('video')
  const [input, edit] = useState({ video: '', up: '', season: '' })
  const items =
    mode === 'season'
      ? [input.season.trim()].filter(Boolean)
      : mode === 'video'
        ? input.video
            .split(/\r?\n/)
            .map((x) => x.trim())
            .filter(Boolean)
        : split(input.up)
  return (
    <>
      <header>
        <div>
          <h1>字幕下载</h1>
          <p>下载 JSON 和 ASS 字幕，可同时导出纯文本。</p>
        </div>
        <SummarizeButton {...props} />
      </header>
      <div className="panel">
        <div className="tabs">
          {(['video', 'up', 'season'] as const).map((m) => (
            <button key={m} className={mode === m ? 'current' : ''} onClick={() => select(m)}>
              {m === 'up' ? <Users /> : m === 'video' ? <FileVideo /> : <ListVideo />}
              {labels[m]}
            </button>
          ))}
        </div>
        <div className="grid gap-5 p-6">
          <textarea
            rows={mode === 'season' ? 2 : 5}
            value={input[mode]}
            placeholder={
              mode === 'up'
                ? '输入 UP 主名称、UID 或空间链接，每行一个'
                : mode === 'season'
                  ? '输入合集链接或 UID,合集 ID'
                  : '粘贴视频链接或 BV 号，每行一个，自动去重'
            }
            onChange={(e) => edit({ ...input, [mode]: e.target.value })}
          />
          {mode !== 'video' && <DateFilter mode={mode} {...props} />}
          <Preferences {...props} mode={mode} />
        </div>
        <div className="foot line">
          <div className="min-w-0">
            <span>
              共 {items.length} {mode === 'up' ? '位 UP 主' : mode === 'season' ? '个合集' : '个视频'}
            </span>
            <div className="caption" title={s.config.downloads}>
              <FolderOpen />
              <span className="truncate">
                {s.config.downloads} \{' '}
                {mode === 'up' ? 'UP 主名称' : mode === 'season' ? '合集名称' : localDay()}
              </span>
            </div>
          </div>
          <B
            variant="default"
            disabled={!items.length}
            onClick={() => run({ type: 'start', kind: mode, items })}
          >
            <Download />
            开始下载
          </B>
        </div>
      </div>
      <Jobs {...props} kinds={[mode, 'summary']} />
    </>
  )
}
const size = (n: number) =>
  n >= 1073741824 ? (n / 1073741824).toFixed(2) + ' GB' : (n / 1048576).toFixed(1) + ' MB'
export function Converter(props: Props) {
  const { s, run } = props
  const [rows, load] = useState<Cache[]>([]),
    [selected, select] = useState<string[]>([]),
    [linked, link] = useState(false),
    [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const completed = s.jobs.filter(
    (j) => j.kind === 'cache' && !['waiting', 'running'].includes(j.status),
  ).length
  const refresh = async () => {
    setBusy(true)
    const data = await run({ type: 'scan' })
    setBusy(false)
    const list = data?.rows || []
    load(list)
    select(list.filter((r) => !r.issue && !r.exists).map((r) => r.folder))
    setNote(data?.notice || '')
  }
  useEffect(() => {
    void refresh()
  }, [s.config.root, s.config.out, completed])
  const available = rows.filter((r) => !r.issue && !r.exists).map((r) => r.folder)
  const running = s.jobs.some((j) => j.kind === 'cache' && ['waiting', 'running'].includes(j.status))
  return (
    <>
      <header>
        <div>
          <h1>缓存转换</h1>
          <p>将本地缓存无损封装为 MP4，保留原始文件。</p>
        </div>
        <B onClick={refresh} disabled={busy}>
          <RefreshCw className={busy ? 'spin' : ''} />
          刷新
        </B>
      </header>
      <div
        className="panel grow flex flex-col min-h-[420px]"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          const f = e.dataTransfer.files[0]
          if (f) void run({ type: 'path', key: 'root', drop: window.desktop.filePath(f) })
        }}
      >
        <div className="p-5 grid gap-3">
          <Path {...props} field="root" />
          <Path {...props} field="out" />
          <MediaToolsView {...props} compact />
        </div>
        <div className="scroll grow basis-0 min-h-44">
          <table>
            <thead>
              <tr>
                <th>
                  <Total
                    checked={selected.length}
                    total={available.length}
                    set={(b) => select(b ? available : [])}
                  />
                </th>
                <th>视频 / 输出文件</th>
                <th>分 P</th>
                <th>状态</th>
                <th>大小</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.folder}>
                  <td>
                    <input
                      type="checkbox"
                      checked={selected.includes(r.folder)}
                      disabled={!!r.issue || r.exists}
                      onChange={(e) =>
                        select(
                          e.target.checked
                            ? [...selected, r.folder]
                            : selected.filter((v) => v !== r.folder),
                        )
                      }
                    />
                  </td>
                  <td>
                    <div className="truncate max-w-[350px]" title={r.file || r.title}>
                      {r.file || r.title}
                    </div>
                  </td>
                  <td>{r.p ? 'P' + r.p : '—'}</td>
                  <td className={r.issue ? 'bad' : r.exists ? 'muted' : 'good'}>
                    {r.issue || (r.exists ? '已转换' : '可转换')}
                  </td>
                  <td>{size(r.size)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && (
            <Empty
              icon={<Clapperboard />}
              title={busy ? '正在扫描…' : '拖入 B 站缓存文件夹'}
              note={note || '也可以点击上方「浏览」选择包含 videoInfo.json 的缓存目录。'}
            />
          )}
        </div>
        <div className="line foot">
          <span>
            已选 <b className="accent">{selected.length}</b> 个视频 ·{' '}
            {size(rows.reduce((n, r) => n + (selected.includes(r.folder) ? r.size : 0), 0))}
          </span>
          <div className="row">
            <Toggle label="同时下载对应字幕" value={linked} set={link} />
            <B
              variant="default"
              disabled={busy || !selected.length || running || s.tools.phase !== 'ready'}
              onClick={async () => {
                if (await run({ type: 'start', kind: 'cache', items: selected, linked })) link(false)
              }}
            >
              <ArrowDownToLine />
              开始转换
            </B>
          </div>
        </div>
      </div>
      <Jobs {...props} kinds={['cache']} compact />
    </>
  )
}
export function SettingsPage(props: Props) {
  const c = props.s.config
  const set = (p: Partial<typeof c>) => configure(props, p)
  return (
    <>
      <header>
        <h1>设置</h1>
      </header>
      <AISettings {...props} />
      <section className="panel settings">
        <h2>外观</h2>
        <div className="line">
          主题
          <select value={c.theme} onChange={(e) => set({ theme: e.target.value as typeof c.theme })}>
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </div>
      </section>
      <section className="panel settings">
        <h2>字幕下载</h2>
        <Path {...props} field="downloads" />
        <div className="line">
          <span>任务间隔（毫秒）</span>
          <input
            type="number"
            min={0}
            max={60000}
            step={100}
            value={c.delay}
            onChange={(e) => set({ delay: Math.min(60000, Math.max(0, Math.floor(+e.target.value))) })}
          />
        </div>
        <Toggle label="在字幕文件名前添加视频标题" value={c.prefix} set={(prefix) => set({ prefix })} />
        <Toggle
          label="UP 主与订阅按「发布日期_标题」命名视频文件夹"
          value={c.dated}
          set={(dated) => set({ dated })}
        />
      </section>
      <section className="panel settings">
        <h2>缓存转换</h2>
        <MediaToolsView {...props} />
        <Toggle label="转换后完整解码校验（耗时较长）" value={c.verify} set={(verify) => set({ verify })} />
        <p>默认检查音视频轨道和时长。已存在的 MP4 自动跳过。</p>
      </section>
      <p className="muted text-xs">Bilibili Plus　1.2.0　·　Windows x64</p>
    </>
  )
}
