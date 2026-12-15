import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  CalendarCheck2,
  Captions,
  Clapperboard,
  ListChecks,
  Settings,
  ClipboardPaste,
  LogOut,
  RefreshCw,
  ChevronRight,
  X,
} from 'lucide-react'
import logo from './logo.svg'
import { Daily, Downloads, Converter, SettingsPage } from './pages'
import { Jobs } from './tasks'
import { B, Modal, type Run } from './controls'
import type { Bridge, State } from './types'
import './ui.css'
declare global {
  interface Window {
    desktop: Bridge
  }
}
const pages = [
  ['每日订阅', CalendarCheck2],
  ['字幕下载', Captions],
  ['缓存转换', Clapperboard],
  ['任务中心', ListChecks],
  ['设置', Settings],
] as const
function App() {
  const [s, update] = useState<State>(),
    [page, go] = useState(0),
    [login, show] = useState(false),
    [toast, say] = useState(''),
    [busy, wait] = useState(false)
  const run: Run = async (a) => {
    try {
      const next = await window.desktop.call(a)
      if (a.type !== 'report' && a.type !== 'library' && a.type !== 'testModel') update(next)
      if (next.notice && a.type !== 'scan') say(next.notice)
      if (a.type === 'start') say('已加入任务队列')
      if (a.type === 'retry') say('已加入重试队列')
      return next
    } catch (e) {
      say(
        String(e)
          .replace(/^.*?Error: (?:Error: )?/, '')
          .replace(/^Error invoking remote method 'desktop': /, ''),
      )
    }
  }
  useEffect(() => {
    void run({ type: 'state' })
    return window.desktop.on(update)
  }, [])
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => say(''), 4200)
      return () => clearTimeout(t)
    }
  }, [toast])
  useEffect(() => {
    document.documentElement.dataset.theme = s?.config.theme || 'system'
  }, [s?.config.theme])
  if (!s) return <div className="p-8">{toast || '正在加载…'}</div>
  const { state, name } = s.account
  const status = {
    empty: '未登录',
    checking: '检测中',
    offline: '网络异常',
    invalid: '登录已失效',
    valid: name || '已登录',
  }[state]
  const pending = s.jobs.filter((j) => ['running', 'waiting'].includes(j.status)).length
  const props = { s, run }
  const auth = async (type: 'check' | 'import' | 'logout') => {
    wait(true)
    const ok = await run({ type })
    wait(false)
    if (ok && type !== 'check') {
      show(false)
      say(type === 'import' ? '登录状态已更新' : '已退出登录')
    }
  }
  const importButton = (
    <B size="sm" disabled={busy || state === 'checking'} onClick={() => auth('import')}>
      <ClipboardPaste />
      {state === 'valid' ? '更新 Cookie' : '从剪贴板导入 Cookie'}
    </B>
  )
  return (
    <div className="app">
      <aside>
        <div className="brand">
          <img src={logo} />
          <strong>
            Bilibili <span>Plus</span>
          </strong>
        </div>
        <nav>
          {pages.map(([label, Icon], i) => (
            <React.Fragment key={i}>
              {i === 3 && <hr />}
              <button className={page === i ? 'active' : ''} onClick={() => go(i)}>
                <Icon />
                {label}
                {i === 3 && !!pending && <em>{pending}</em>}
              </button>
            </React.Fragment>
          ))}
        </nav>
        <div className="user">
          <button className="account" onClick={() => show(true)} title="账号管理">
            <span className={'lamp is-' + state} />
            <b className="truncate">{status}</b>
            <ChevronRight />
          </button>
          {importButton}
        </div>
      </aside>
      <main hidden={page !== 0}>
        <Daily {...props} openSettings={() => go(4)} />
      </main>
      <main hidden={page !== 1}>
        <Downloads {...props} openSettings={() => go(4)} />
      </main>
      {page === 2 && (
        <main>
          <Converter {...props} />
        </main>
      )}
      {page === 3 && (
        <main>
          <Jobs {...props} />
        </main>
      )}
      {page === 4 && (
        <main>
          <SettingsPage {...props} />
        </main>
      )}
      {login && (
        <Modal title="账号管理" close={() => show(false)}>
          <div className="row">
            <span className={'lamp is-' + state} />
            {status}
          </div>
          <p>点击导入时读取剪贴板，验证通过后在本机加密保存。支持 Cookie 请求头和 Netscape 格式。</p>
          <div className="row">
            {importButton}
            <B size="sm" disabled={busy || state === 'checking'} onClick={() => auth('check')}>
              <RefreshCw />
              检测
            </B>
            {state !== 'empty' && (
              <B size="sm" variant="ghost" onClick={() => auth('logout')}>
                <LogOut />
                退出登录
              </B>
            )}
          </div>
          {toast && <p role="alert">{toast}</p>}
        </Modal>
      )}
      {toast && !login && (
        <button role="alert" className="toast" onClick={() => say('')}>
          {toast}
          <X />
        </button>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
