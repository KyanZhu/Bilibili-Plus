import { build } from 'esbuild'
import sharp from 'sharp'
import ico from 'png-to-ico'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
createRequire(import.meta.url)('electron')
for (const name of ['ffmpeg.exe', 'ffprobe.exe']) {
  if (!existsSync('resources/bin/' + name))
    throw Error('请先准备 resources/bin/' + name + '，详见 README.md')
}
await build({
  entryPoints: ['src/main.ts', 'src/preload.ts'],
  platform: 'node',
  bundle: true,
  format: 'cjs',
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  external: ['electron'],
  target: 'node22',
})
const sizes = [16, 32, 48, 64, 128, 256]
const icons = await Promise.all(
  sizes.map((n) => sharp('src/logo.svg', { density: 512 }).resize(n, n).png().toBuffer()),
)
await writeFile('resources/icon.ico', await ico(icons))
await writeFile('dist/icon.png', icons.at(-1))
