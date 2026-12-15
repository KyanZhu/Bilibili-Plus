import { statSync } from 'node:fs'
import { dailyFile } from './reports'
import { localDay, scopeName, type Settings, type Provider, type Plan } from './types'
import type { Queue, Spec } from './queue'
import type { Store } from './store'

function runKey(p: Plan, date: string) {
  return 'scheduled:' + JSON.stringify([date, p.time, p.group])
}
function clock(now: Date) {
  return String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0')
}
export function nextRun(store: Store, p: Plan, now: Date) {
  if (!p.enabled) return ''
  const day = localDay(now)
  if (store.get(runKey(p, day))) {
    const tomorrow = new Date(now)
    tomorrow.setDate(tomorrow.getDate() + 1)
    return localDay(tomorrow) + ' ' + p.time
  }
  return clock(now) >= p.time ? '等待补跑' : day + ' ' + p.time
}
export function summarySpec(config: Settings, target: Provider, date: string, group: string): Spec {
  return {
    kind: 'summary',
    input: date + ' · ' + scopeName(group),
    group: group === '*' ? undefined : group,
    config,
    date,
    target,
  }
}
export function tick(store: Store, queue: Queue, settings: Settings, p: Plan, target: Provider, now: Date) {
  if (!p.enabled || clock(now) < p.time) return false
  const date = localDay(now),
    key = runKey(p, date)
  if (store.get(key)) return false
  const group = p.group === '*' ? undefined : p.group
  const members = store.members().filter((m) => group === undefined || m.group === group)
  const config: Settings = {
    ...settings,
    modes: {
      ...settings.modes,
      sub: {
        ...settings.modes.sub,
        today: true,
        from: '',
        to: '',
        incremental: true,
        text: 'merge',
      },
    },
  }
  const batch: Spec[] = members.map((member) => ({
    kind: 'sub',
    member,
    input: member.mid,
    config,
    date,
    group,
    scheduled: true,
  }))
  if (batch.length && p.summarize) {
    const file = dailyFile(settings.downloads, date, p.group)
    const previousBytes = statSync(file, { throwIfNoEntry: false })?.size || 0
    batch.push({ ...summarySpec(config, target, date, p.group), previousBytes, scheduled: true })
  }
  const status =
    date +
    ' ' +
    clock(now) +
    ' · ' +
    scopeName(p.group) +
    ' · ' +
    (members.length ? '已提交 ' + members.length + ' 位 UP 主' : '没有匹配的订阅')
  // The schedule marker and all queued tasks must survive a restart together.
  queue.enqueue(batch, () => {
    store.set(key, '1')
    store.set('lastSchedule', status)
  })
  return true
}
