import { useState, lazy, Suspense } from 'react'
import {
  FolderOpen,
  RotateCcw,
  X,
  History,
  ChevronRight,
  LoaderCircle,
  ListChecks,
  BookOpen,
} from 'lucide-react'
import { labels, type Kind, type Job } from './types'
import { B, Empty, Modal, type Props } from './controls'
const ReportView = lazy(() => import('./report-view'))
const names = {
  waiting: '等待中',
  running: '进行中',
  done: '已完成',
  failed: '失败',
  cancelled: '已取消',
  skipped: '已跳过',
}
export function Status({ job }: { job: Job }) {
  return (
    <span title={job.message} className={'status ' + job.status}>
      {job.status === 'running' ? <LoaderCircle className="spin" /> : <i />}
      {names[job.status]}
    </span>
  )
}
export function Jobs({ kinds, compact = false, s, run }: Props & { kinds?: Kind[]; compact?: boolean }) {
  const [id, choose] = useState(''),
    [filter, set] = useState('all')
  const [preview, showReport] = useState('')
  const jobs = s.jobs.filter((j) => !kinds || kinds.includes(j.kind))
  const active = jobs.filter((j) => ['running', 'waiting'].includes(j.status))
  const failed = jobs.filter((j) => j.status === 'failed')
  const items = filter === 'active' ? active : filter === 'failed' ? failed : jobs
  const shown = kinds
    ? [...items]
        .sort(
          (a, b) =>
            Number(b.status === 'running') - Number(a.status === 'running') ||
            Number(a.status === 'waiting') - Number(b.status === 'waiting'),
        )
        .slice(0, compact ? 1 : 4)
    : items
  const selected = s.jobs.find((j) => j.id === id)
  function actions(j: Job) {
    return (
      <div className="row">
        {['waiting', 'running'].includes(j.status) ? (
          <B size="icon" title="取消任务" variant="ghost" onClick={() => run({ type: 'cancel', id: j.id })}>
            <X />
          </B>
        ) : (
          <>
            {j.report && (
              <B
                size="sm"
                title="阅读 AI 总结"
                onClick={async () => {
                  const info = await run({ type: 'report', id: j.id })
                  if (info?.preview) {
                    choose('')
                    showReport(info.preview)
                  }
                }}
              >
                <BookOpen />
                查看总结
              </B>
            )}
            {['failed', 'cancelled'].includes(j.status) && (
              <B size="icon" variant="ghost" title="重试" onClick={() => run({ type: 'retry', id: j.id })}>
                <RotateCcw />
              </B>
            )}
            {j.dir && (
              <B
                size="icon"
                variant="ghost"
                title="打开输出目录"
                onClick={() => run({ type: 'open', id: j.id })}
              >
                <FolderOpen />
              </B>
            )}
          </>
        )}
      </div>
    )
  }
  if (!jobs.length && compact) return null
  return (
    <>
      {!kinds && (
        <header>
          <div>
            <h1>任务中心</h1>
            <p>
              进行中 {active.length}　·　失败 {failed.length}　·　最近 {jobs.length} 项任务
            </p>
          </div>
        </header>
      )}
      <section className={'panel ' + (kinds ? '' : 'grow')}>
        {!kinds ? (
          <div className="tabs">
            {['all', 'active', 'failed'].map((key, i) => (
              <button key={key} className={filter === key ? 'current' : ''} onClick={() => set(key)}>
                {['全部任务', '进行中', '失败'][i]}
              </button>
            ))}
          </div>
        ) : (
          !compact && (
            <h3>
              <History />
              最近任务
            </h3>
          )
        )}
        {!shown.length && <Empty icon={<ListChecks />} title="暂无任务" />}
        {shown.map((j) => (
          <div className="job" key={j.id}>
            <button title="查看详情" className="jobname" onClick={() => choose(j.id)}>
              <span className="truncate">
                <small>
                  {j.scheduled ? '定时 · ' : ''}
                  {labels[j.kind]}
                </small>
                {j.title}
              </span>
              <p className="truncate">{j.message}</p>
              {j.status === 'running' && <progress value={j.progress} max={100} />}
            </button>
            <time>
              {new Date(j.time).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
            </time>
            <Status job={j} />
            {actions(j)}
            <B variant="ghost" size="icon" title="任务详情" onClick={() => choose(j.id)}>
              <ChevronRight />
            </B>
          </div>
        ))}
      </section>
      {preview && (
        <Modal title="AI 总结" close={() => showReport('')}>
          <Suspense fallback={<p>正在打开总结…</p>}>
            <ReportView text={preview} run={run} />
          </Suspense>
        </Modal>
      )}
      {selected && (
        <Modal title="任务详情" close={() => choose('')}>
          <div className="line">
            <Status job={selected} />
            {actions(selected)}
          </div>
          <b>{selected.title}</b>
          {selected.period && <p>发布日期　{selected.period}</p>}
          <div>{selected.message}</div>
          <p>{selected.dir}</p>
          <div className="logs">
            {selected.detail.map((v, i) => (
              <div key={i}>{v}</div>
            ))}
          </div>
          <p>{new Date(selected.time).toLocaleString('zh-CN')}</p>
        </Modal>
      )}
    </>
  )
}
