import { useState } from 'react'
import { Clock3, KeyRound, Save, Sparkles, Timer, PlugZap, X } from 'lucide-react'
import { B, Modal, Toggle, type Props } from './controls'
import { scopeName, type Provider } from './types'

function GroupField({
  groups,
  value,
  set,
}: {
  groups: string[]
  value: string
  set: (group: string) => void
}) {
  return (
    <label className="field">
      订阅范围
      <select value={value} onChange={(e) => set(e.target.value)}>
        {['*', ...groups, ''].map((g) => (
          <option key={g} value={g}>
            {scopeName(g)}
          </option>
        ))}
      </select>
    </label>
  )
}
export function AISettings({ s, run }: Props) {
  const [value, set] = useState<Provider>(s.provider)
  const [key, edit] = useState('')
  const [remove, clear] = useState(false)
  const [saving, busy] = useState(false)
  const [testing, test] = useState(false)
  const [result, setResult] = useState<Props['s']['modelTest']>()
  const saved =
    !!s.provider.model &&
    s.provider.baseUrl === value.baseUrl &&
    s.provider.model === value.model &&
    !key &&
    !remove
  async function check() {
    if (testing) {
      await run({ type: 'cancelTest' })
      return
    }
    test(true)
    setResult(undefined)
    const reply = await run({ type: 'testModel', target: s.provider })
    setResult(reply?.modelTest)
    test(false)
  }
  const oldKey = s.hasKey && s.provider.baseUrl === value.baseUrl
  async function save() {
    setResult(undefined)
    busy(true)
    const data = await run({ type: 'provider', value, apiKey: remove ? '' : key.trim() || undefined })
    if (data) {
      set(data.provider)
      edit('')
      clear(false)
    }
    busy(false)
  }
  return (
    <section className="panel settings">
      <div className="line">
        <h2 className="row">
          <Sparkles />
          AI 总结
        </h2>
        <div className="row">
          <B
            size="sm"
            disabled={!testing && (saving || !saved)}
            onClick={check}
            title={saved ? '仅发送「只回复 OK」，可能产生少量费用' : '请先保存 AI 设置'}
          >
            {testing ? <X /> : <PlugZap />}
            {testing ? '取消测试' : '测试接口'}
          </B>
          <B size="sm" disabled={saving || testing} onClick={save}>
            <Save />
            保存 AI 设置
          </B>
        </div>
      </div>
      <div className="provider-grid">
        <label className="field">
          接口地址
          <input
            placeholder="https://example.com/v1"
            value={value.baseUrl}
            onChange={(e) => set({ ...value, baseUrl: e.target.value })}
            spellCheck={false}
          />
        </label>
        <label className="field">
          模型名称
          <input
            placeholder="模型 ID"
            value={value.model}
            onChange={(e) => set({ ...value, model: e.target.value })}
            spellCheck={false}
          />
        </label>
      </div>
      <div className="row">
        <label className="field grow">
          API 密钥
          <input
            type="password"
            autoComplete="new-password"
            value={key}
            disabled={remove}
            placeholder={
              remove ? '保存后清除密钥' : oldKey ? '已加密保存，留空保持不变' : '本地服务无需密钥时可留空'
            }
            onChange={(e) => edit(e.target.value)}
          />
        </label>
        {oldKey && (
          <B
            size="sm"
            className="self-end"
            onClick={() => {
              edit('')
              clear(!remove)
            }}
          >
            <KeyRound />
            {remove ? '撤销清除' : '清除密钥'}
          </B>
        )}
      </div>
      <p>
        使用 OpenAI 兼容的 Chat Completions 接口，支持本机 HTTP 和远程
        HTTPS。更换地址需重新填写密钥。测试只发送「只回复 OK」，可能产生少量费用，不发送字幕。
      </p>
      {testing && <p role="status">正在测试已保存的接口和模型…</p>}
      {result && saved && (
        <p role="status" className={result.ok ? 'good' : 'bad'}>
          {result.message}
        </p>
      )}
    </section>
  )
}

export function ScheduleButton({ s, run }: Props) {
  const [opened, open] = useState(false)
  const [v, set] = useState(s.plan)
  const [busy, wait] = useState(false)
  const [warning, warn] = useState('')
  const close = () => open(false)
  const ready = !!s.provider.model
  const save = async () => {
    wait(true)
    const ok = await run({ type: 'plan', value: v })
    wait(false)
    if (ok) close()
    else warn('计划未保存，请检查时间、分组和 AI 设置。')
  }
  const now = new Date()
  const passed =
    v.time <= String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0')
  return (
    <>
      <B
        size="sm"
        title={s.plan.enabled ? '下次运行 ' + s.nextRun : '设置定时更新'}
        onClick={() => {
          warn('')
          set(s.plan)
          open(true)
        }}
      >
        <Clock3 />
        {s.plan.enabled ? '每天 ' + s.plan.time : '定时更新'}
      </B>
      {opened && (
        <Modal title="定时更新" close={close}>
          <Toggle label="每天自动更新订阅" value={v.enabled} set={(enabled) => set({ ...v, enabled })} />
          <div className="form-pair">
            <label className="field">
              本地时间
              <input
                type="time"
                required
                value={v.time}
                onChange={(e) => set({ ...v, time: e.target.value })}
              />
            </label>
            <GroupField groups={s.groups} value={v.group} set={(group) => set({ ...v, group })} />
          </div>
          <p>
            每天增量下载当天发布的视频字幕，生成 TXT
            汇总。应用关闭期间错过的任务会在当天重开时补跑，次日不追补。
          </p>
          {ready ? (
            <>
              <Toggle
                label="有新增字幕时自动生成 AI 日报"
                value={v.summarize}
                set={(summarize) => set({ ...v, summarize })}
              />
              {v.summarize && (
                <p className="callout">
                  当日该范围的字幕将合并为一次请求，发送给 {s.provider.baseUrl}，使用模型 {s.provider.model}
                  ，可能产生费用。
                </p>
              )}
            </>
          ) : (
            <p>如需在更新后自动总结，请先在设置中配置 AI 服务。</p>
          )}
          {s.plan.enabled && (
            <p>
              下次运行　{s.nextRun} · {scopeName(s.plan.group)}
            </p>
          )}
          {s.lastRun && <p>上次检查　{s.lastRun}</p>}
          {v.enabled && passed && (
            <p className="accent">已过设定时间，若此计划今天尚未执行，保存后会立即补跑。</p>
          )}
          {warning && <p role="alert">{warning}</p>}
          <div className="row justify-end">
            <B onClick={close}>取消</B>
            <B variant="default" disabled={busy || !v.time} onClick={save}>
              <Timer />
              保存计划
            </B>
          </div>
        </Modal>
      )}
    </>
  )
}
