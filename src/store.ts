import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { settings, type Member, type Settings, type Job } from './types'
import { safe } from './files'
export class Store {
  sql: DatabaseSync
  constructor(path: string) {
    this.sql = new DatabaseSync(path)
    this.sql.exec(
      'PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT NOT NULL); CREATE TABLE IF NOT EXISTS downloads(dir TEXT PRIMARY KEY,stamp TEXT NOT NULL); CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,job TEXT NOT NULL,spec TEXT NOT NULL); CREATE TABLE IF NOT EXISTS members(mid TEXT PRIMARY KEY,name TEXT NOT NULL,grp TEXT NOT NULL); CREATE TABLE IF NOT EXISTS groups(name TEXT PRIMARY KEY COLLATE NOCASE)',
    )
    for (const row of this.sql
      .prepare("SELECT id,job FROM tasks WHERE json_extract(job,'$.status') IN ('waiting','running')")
      .all()) {
      const job = JSON.parse(String(row.job))
      this.update({ ...job, status: 'cancelled', message: '上次退出时中断' })
    }
  }
  get(k: string) {
    return this.sql.prepare('SELECT v FROM kv WHERE k=?').get(k)?.v as string | undefined
  }
  set(k: string, v: string) {
    this.sql.prepare('INSERT OR REPLACE INTO kv VALUES(?,?)').run(k, v)
  }
  config(initial: Settings) {
    return settings.safeParse(JSON.parse(this.get('config') || 'null')).data || initial
  }
  lookup(path: string) {
    return this.sql.prepare('SELECT stamp FROM downloads WHERE dir=?').get(path)?.stamp as
      string | undefined
  }
  record(path: string, value: string) {
    this.sql.prepare('INSERT OR REPLACE INTO downloads VALUES(?,?)').run(path, value)
  }
  add(job: Job, spec: unknown) {
    this.sql
      .prepare('INSERT INTO tasks VALUES(?,?,?)')
      .run(job.id, JSON.stringify(job), JSON.stringify(spec))
  }
  update(job: Job) {
    this.sql.prepare('UPDATE tasks SET job=? WHERE id=?').run(JSON.stringify(job), job.id)
  }
  finish(job: Job, spec: unknown) {
    this.sql
      .prepare('UPDATE tasks SET job=?,spec=? WHERE id=?')
      .run(JSON.stringify(job), JSON.stringify(spec), job.id)
  }
  history(): Job[] {
    return this.sql
      .prepare('SELECT job FROM tasks ORDER BY rowid DESC LIMIT 200')
      .all()
      .map((row) => JSON.parse(String(row.job)))
  }
  spec(id: string) {
    return JSON.parse(String(this.sql.prepare('SELECT spec FROM tasks WHERE id=?').get(id)?.spec || 'null'))
  }
  members() {
    return this.sql.prepare('SELECT mid,name,grp AS "group" FROM members ORDER BY rowid').all() as Member[]
  }
  groups() {
    return this.sql
      .prepare('SELECT name FROM groups')
      .all()
      .map((r) => String(r.name))
      .sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }
  create(name: string) {
    if (!name.trim() || safe(name) !== name.trim()) throw Error('分组名不能为空或包含文件名特殊字符')
    this.sql.prepare('INSERT OR IGNORE INTO groups VALUES(?)').run(name.trim())
  }
  remove(name: string) {
    this.transaction(() => {
      this.sql.prepare("UPDATE members SET grp='' WHERE grp=?").run(name)
      this.sql.prepare('DELETE FROM groups WHERE name=?').run(name)
    })
  }
  transaction(fn: () => void) {
    this.sql.exec('BEGIN IMMEDIATE')
    try {
      fn()
      this.sql.exec('COMMIT')
    } catch (e) {
      this.sql.exec('ROLLBACK')
      throw e
    }
  }
  unsubscribe(mid: string) {
    this.sql.prepare('DELETE FROM members WHERE mid=?').run(mid)
  }
  save(m: Member, replace = true) {
    if (!/^\d+$/.test(m.mid)) throw Error('UID 无效')
    if (m.group) this.create(m.group)
    this.sql
      .prepare('INSERT OR ' + (replace ? 'REPLACE' : 'IGNORE') + ' INTO members VALUES(?,?,?)')
      .run(m.mid, m.name, m.group)
  }
  migrate(dir: string) {
    const subs = join(dir, 'subscriptions.json'),
      groups = join(dir, 'subscription-groups.json')
    if (!existsSync(subs) && !existsSync(groups)) return false
    function list(path: string) {
      if (!existsSync(path)) return []
      const parsed = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
      if (!Array.isArray(parsed)) throw Error('旧版订阅格式错误')
      return parsed
    }
    this.transaction(() => {
      for (const g of list(groups)) {
        const name = typeof g === 'string' ? g : g?.name
        if (name) this.create(safe(name))
      }
      for (const m of list(subs)) {
        if (m.enabled !== false)
          this.save(
            { mid: String(m.mid), name: String(m.name || m.mid), group: m.group ? safe(m.group) : '' },
            false,
          )
      }
      this.set('imported', 'yes')
    })
    return true
  }
}
