// Rasterize the master SVG icons (scripts/icons/icon-full.svg + icon-fg.svg)
// into every size the web app and Android need. Re-run after editing either SVG:
//   npm run icons
import sharp from 'sharp'
import { promises as fs } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const ROOT = resolve(__dirname, '..', '..')
const PUBLIC_DIR = resolve(ROOT, 'public')
const ANDROID_RES = resolve(ROOT, 'android/app/src/main/res')

const ICON_FULL_PATH = resolve(__dirname, 'icon-full.svg')
const ICON_FG_PATH = resolve(__dirname, 'icon-fg.svg')

const ICON_FULL = await fs.readFile(ICON_FULL_PATH)
const ICON_FG = await fs.readFile(ICON_FG_PATH)

async function render(svgBuf, size, outPath, opts = {}) {
  await fs.mkdir(dirname(outPath), { recursive: true })
  // density=384 oversamples librsvg's render before sharp resizes; gives
  // crisper edges at small sizes than rendering directly at the final size.
  let img = sharp(svgBuf, { density: 384 }).resize(size, size, { fit: 'contain' })
  if (opts.roundMask) {
    const mask = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="white"/></svg>`
    )
    img = img.composite([{ input: mask, blend: 'dest-in' }])
  }
  await img.png({ compressionLevel: 9 }).toFile(outPath)
  console.log('  →', outPath.replace(ROOT + '/', ''))
}

console.log('Web icons')
await fs.copyFile(ICON_FULL_PATH, resolve(PUBLIC_DIR, 'favicon.svg'))
console.log('  →', 'public/favicon.svg')
await render(ICON_FULL, 16, resolve(PUBLIC_DIR, 'favicon-16.png'))
await render(ICON_FULL, 32, resolve(PUBLIC_DIR, 'favicon-32.png'))
await render(ICON_FULL, 180, resolve(PUBLIC_DIR, 'apple-touch-icon.png'))
await render(ICON_FULL, 192, resolve(PUBLIC_DIR, 'icon-192.png'))
await render(ICON_FULL, 512, resolve(PUBLIC_DIR, 'icon-512.png'))

console.log('\nAndroid launcher (square)')
const ANDROID_LAUNCHER = [
  ['mdpi', 48], ['hdpi', 72], ['xhdpi', 96], ['xxhdpi', 144], ['xxxhdpi', 192]
]
for (const [bucket, size] of ANDROID_LAUNCHER) {
  await render(ICON_FULL, size, resolve(ANDROID_RES, `mipmap-${bucket}/ic_launcher.png`))
}

console.log('\nAndroid launcher (round)')
for (const [bucket, size] of ANDROID_LAUNCHER) {
  await render(ICON_FULL, size, resolve(ANDROID_RES, `mipmap-${bucket}/ic_launcher_round.png`), { roundMask: true })
}

console.log('\nAndroid adaptive foreground')
// Adaptive foreground PNGs are sized at 108dp (vs 48dp for ic_launcher).
const ANDROID_FG = [
  ['mdpi', 108], ['hdpi', 162], ['xhdpi', 216], ['xxhdpi', 324], ['xxxhdpi', 432]
]
for (const [bucket, size] of ANDROID_FG) {
  await render(ICON_FG, size, resolve(ANDROID_RES, `mipmap-${bucket}/ic_launcher_foreground.png`))
}

console.log('\nDone.')
