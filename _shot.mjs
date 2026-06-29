import { chromium } from 'playwright'
import { writeFileSync } from 'fs'

const URL = process.env.SHOT_URL || 'http://localhost:3000/landing/monitor-preview?key=1'
const OUT_PNG = process.env.SHOT_OUT || 'C:/storelyAI/public/renders/monitor-frame.png'
const OUT_JSON = 'C:/storelyAI/public/renders/monitor-frame.json'
const PREVIEW = 'C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/shot.png'

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
})
const page = await browser.newPage({
  viewport: { width: 1600, height: 1000 },
  deviceScaleFactor: 2,
})
page.on('pageerror', (e) => console.log('[pageerror]', e.message))

await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) =>
  console.log('[goto]', e.message)
)
await page.waitForTimeout(Number(process.env.SHOT_WAIT || 22000))

// Pull pixels from the WebGL canvas, knock out chroma green → transparent,
// crop to the monitor's opaque bounds, and report the screen-hole rect.
const result = await page.evaluate(() => {
  const gl = document.querySelector('canvas')
  if (!gl) return { error: 'no canvas' }
  const w = gl.width
  const h = gl.height
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  ctx.drawImage(gl, 0, 0)
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data

  let oMinX = w, oMinY = h, oMaxX = 0, oMaxY = 0 // opaque (monitor) bounds
  let gMinX = w, gMinY = h, gMaxX = 0, gMaxY = 0 // green (screen) bounds
  const isGreen = (r, g, b) => g > 150 && r < 120 && b < 120

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3]
      if (a < 12) continue
      if (isGreen(r, g, b)) {
        d[i + 3] = 0 // punch the screen hole
        if (x < gMinX) gMinX = x
        if (y < gMinY) gMinY = y
        if (x > gMaxX) gMaxX = x
        if (y > gMaxY) gMaxY = y
        continue
      }
      // green de-spill on bezel edge pixels
      if (g > 90 && g > r && g > b) d[i + 1] = Math.max(r, b)
      if (x < oMinX) oMinX = x
      if (y < oMinY) oMinY = y
      if (x > oMaxX) oMaxX = x
      if (y > oMaxY) oMaxY = y
    }
  }
  ctx.putImageData(img, 0, 0)

  // crop to opaque (monitor) bounds with a small margin
  const pad = 8
  const cx = Math.max(0, oMinX - pad)
  const cy = Math.max(0, oMinY - pad)
  const cw = Math.min(w, oMaxX + pad) - cx
  const ch = Math.min(h, oMaxY + pad) - cy
  const crop = document.createElement('canvas')
  crop.width = cw
  crop.height = ch
  crop.getContext('2d').drawImage(c, cx, cy, cw, ch, 0, 0, cw, ch)

  // screen hole rect, as % of the cropped image
  const screen = {
    leftPct: ((gMinX - cx) / cw) * 100,
    topPct: ((gMinY - cy) / ch) * 100,
    widthPct: ((gMaxX - gMinX) / cw) * 100,
    heightPct: ((gMaxY - gMinY) / ch) * 100,
  }

  return {
    dataUrl: crop.toDataURL('image/png'),
    imgW: cw,
    imgH: ch,
    screen,
  }
})

if (result.error) {
  console.log('[error]', result.error)
} else {
  const base64 = result.dataUrl.split(',')[1]
  writeFileSync(OUT_PNG, Buffer.from(base64, 'base64'))
  writeFileSync(
    OUT_JSON,
    JSON.stringify({ imgW: result.imgW, imgH: result.imgH, screen: result.screen }, null, 2)
  )
  // also a quick visual to the scratchpad for review
  writeFileSync(PREVIEW, Buffer.from(base64, 'base64'))
  console.log('[saved]', OUT_PNG, `${result.imgW}x${result.imgH}`)
  console.log('[screen]', JSON.stringify(result.screen))
}

await browser.close()
