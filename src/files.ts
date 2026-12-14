import { randomUUID } from 'node:crypto'
import { join, dirname } from 'node:path'
import * as fs from 'node:fs/promises'
export function safe(value: unknown, cache = false) {
  let s = String(value ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, cache ? ' ' : '_')
    .replace(/\s+/g, ' ')
    .replace(/^[ .]+|[ .]+$/g, '')
  s = s
    .slice(0, cache ? 180 : 120)
    .replace(/[\ud800-\udbff]$/, '')
    .replace(/[ .]+$/, '')
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i.test(s)) s = '_' + s
  return s || '未命名视频'
}
export async function read(file: string) {
  try {
    return await fs.readFile(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw e
  }
}
export async function atomic(file: string, write: string | ((temp: string) => Promise<void>)) {
  const dir = dirname(file)
  await fs.mkdir(dir, { recursive: true })
  const temp = join(dir, '.bplus-' + randomUUID() + '.tmp')
  try {
    if (typeof write === 'string') await fs.writeFile(temp, write, { flag: 'wx' })
    else await write(temp)
    await fs.rename(temp, file)
  } finally {
    await fs.rm(temp, { force: true })
  }
}
export function error(e: unknown) {
  return e instanceof Error ? e.message : String(e)
}
