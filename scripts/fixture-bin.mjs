import { existsSync } from 'node:fs'
import { delimiter, isAbsolute, join, resolve } from 'node:path'

const override = process.env.BPLUS_FFMPEG_DIR
const dirs = override
  ? [resolve(override)]
  : (process.env.PATH || '').split(delimiter).map((s) => s.trim().replace(/^"(.*)"$/, '$1'))
export const fixtureBin = dirs.find(
  (dir) =>
    isAbsolute(dir) &&
    !/^[\\/]/.test(dir) &&
    ['ffmpeg.exe', 'ffprobe.exe'].every((name) => existsSync(join(dir, name))),
)
if (override && !fixtureBin) throw Error('BPLUS_FFMPEG_DIR 中缺少 ffmpeg.exe 或 ffprobe.exe')
