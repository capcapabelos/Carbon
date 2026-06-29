import { chromium } from 'playwright'
const AUTH_FILE = 'C:/tmp/storely-auth.json'
const SP = 'C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/'
const SLUG = 'node-development-2'

const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader'] })
const context = await browser.newContext({ storageState: AUTH_FILE, viewport: { width: 1600, height: 1000 } })
const page = await context.newPage()
page.on('pageerror', (e) => console.log('[pageerror]', e.message))

await page.goto(`http://localhost:3000/${SLUG}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => console.log('[goto]', e.message))
await page.waitForTimeout(6000)

// Click the Recent item: "customers" (My first project > customers)
const ok = await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll('button'))
  const b = btns.find((e) => /^customers/i.test((e.textContent || '').trim()) && /first project/i.test(e.textContent || ''))
  if (b) { b.click(); return true }
  return false
})
console.log('[clicked-customers]', ok)
await page.waitForTimeout(9000)
console.log('[url]', page.url())
await page.screenshot({ path: SP + 'customers.png' })

const dom = await page.evaluate(() => {
  const n = (s) => document.querySelectorAll(s).length
  const tabs = Array.from(document.querySelectorAll('[role="tab"], button'))
    .map((e) => (e.textContent || '').trim())
    .filter((t) => t && t.length < 24)
    .slice(0, 30)
  return {
    tables: n('table'),
    rows: n('tr'),
    gridRows: n('[role="row"]'),
    cols: n('th, [role="columnheader"]'),
    canvasEls: n('canvas'),
    headingText: (document.querySelector('h1, h2')?.textContent || '').trim().slice(0, 60),
    tabs,
  }
})
console.log('[dom]', JSON.stringify(dom))
await browser.close()
