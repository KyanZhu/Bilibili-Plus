import { useEffect } from 'react'
import { Download, FolderOpen, FolderSearch, RefreshCw } from 'lucide-react'
import { B, type Props } from './controls'
import { essentials } from './types'

const sources = { system: '系统 PATH', manual: '手动指定', managed: '应用已安装' }

export function MediaToolsView({ s, run, compact }: Props & { compact?: boolean }) {
  const tools = s.tools
  const running = s.jobs.some((j) => j.kind === 'cache' && ['waiting', 'running'].includes(j.status))
  useEffect(() => {
    if (tools.phase === 'idle') void run({ type: 'toolDetect' })
  }, [tools.phase])

  if (tools.phase === 'idle' || tools.phase === 'checking')
    return (
      <div className="row muted h-9" role="status">
        <RefreshCw className="spin size-4" />
        正在检测 FFmpeg 和 FFprobe…
      </div>
    )

  if (tools.phase === 'downloading' || tools.phase === 'extracting')
    return (
      <div className="line">
        <span role="status">
          {tools.phase === 'downloading'
            ? '正在下载 FFmpeg · ' + tools.percent + '%'
            : '正在解压并验证 FFmpeg…'}
        </span>
        <progress
          aria-label="FFmpeg 安装进度"
          className="grow max-w-[45%] h-2"
          max={100}
          value={tools.phase === 'downloading' ? tools.percent : undefined}
        />
        <B size="sm" onClick={() => run({ type: 'toolCancel' })}>
          取消安装
        </B>
      </div>
    )

  const ready = tools.phase === 'ready'
  const manual =
    tools.phase === 'ready' ? tools.source === 'manual' : tools.phase === 'missing' && tools.manual
  return (
    <div className="line flex-wrap">
      <div className="min-w-0 flex-1 pl-1" role="status">
        {tools.phase === 'ready' && (
          <>
            <div className="row text-[13px]" title={tools.version + ' · ' + tools.dir}>
              <span className="lamp is-valid" />
              <strong>FFmpeg {tools.version.split('-')[0]}</strong>
              <span className="muted">{sources[tools.source]}</span>
            </div>
            {!compact && (
              <p className="truncate mt-1" title={tools.dir}>
                {tools.dir}
              </p>
            )}
          </>
        )}
        {tools.phase === 'missing' && (
          <>
            <div className="row">
              <span className="lamp" />
              <strong>缓存转换需要 FFmpeg</strong>
            </div>
            <p className="mt-1">
              Gyan Essentials {essentials.version} · 下载约 {Math.round(essentials.bytes / 1e6)}{' '}
              MB，安装后约 221 MB
            </p>
            {tools.message && <p className="mt-1">{tools.message}</p>}
          </>
        )}
      </div>
      <div className="row flex-wrap">
        {manual && (
          <B disabled={running} variant="ghost" size="sm" onClick={() => run({ type: 'toolAuto' })}>
            恢复自动检测
          </B>
        )}
        <B
          disabled={running}
          size="icon"
          variant="ghost"
          aria-label="重新检测 FFmpeg"
          title="重新检测 FFmpeg"
          onClick={() => run({ type: 'toolDetect' })}
        >
          <RefreshCw />
        </B>
        {ready && !compact && (
          <B size="sm" aria-label="打开 FFmpeg 目录" onClick={() => run({ type: 'toolOpen' })}>
            <FolderOpen />
            打开
          </B>
        )}
        <B
          disabled={running}
          size="sm"
          variant={ready ? 'ghost' : 'outline'}
          aria-label="选择 FFmpeg 目录"
          title="选择包含 ffmpeg.exe 和 ffprobe.exe 的目录"
          onClick={() => run({ type: 'toolPick' })}
        >
          <FolderSearch />
          {ready ? '更换目录' : '选择目录'}
        </B>
        {!ready && (
          <B disabled={running} variant="default" size="sm" onClick={() => run({ type: 'toolInstall' })}>
            <Download />
            下载安装
          </B>
        )}
      </div>
    </div>
  )
}
