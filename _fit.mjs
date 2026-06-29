import { chromium } from 'playwright'

const URL = 'http://localhost:3000/landing/monitor-preview?m=fit'
const OUT = 'C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/fit.png'

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
})
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 1 })
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => console.log('[goto]', e.message))
await page.waitForTimeout(Number(process.env.SHOT_WAIT || 20000))
await page.screenshot({ path: OUT })
console.log('[saved]', OUT)
await browser.close()
