import { chromium } from 'playwright'

const AUTH_FILE = 'C:/tmp/storely-auth.json'
const SP = 'C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/'
const SLUG = 'node-development-2'

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
})
const context = await browser.newContext({
  storageState: AUTH_FILE,
  viewport: { width: 1440, height: 900 },
  colorScheme: 'dark', // <-- match the user's real dark UI
})
const page = await context.newPage()
page.on('pageerror', (e) => console.log('[pageerror]', e.message))

// 1) Dashboard (dark)
await page.goto(`http://localhost:3000/${SLUG}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => console.log('[goto]', e.message))
await page.waitForTimeout(6000)
console.log('[dash-bg]', await page.evaluate(() => getComputedStyle(document.body).backgroundColor))
await page.screenshot({ path: SP + 'dash-dark.png' })

// 2) Canvas list (dark) → open "nah" (10 nodes)
await page.goto(`http://localhost:3000/${SLUG}/canvas/list`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => console.log('[goto]', e.message))
await page.waitForTimeout(5000)
const clicked = await page.evaluate(() => {
  const all = Array.from(document.querySelectorAll('*'))
  const titleEl = all.find((e) => e.children.length === 0 && e.textContent.trim() === 'nah')
  if (!titleEl) return false
  let el = titleEl
  for (let i = 0; i < 7 && el; i++) {
    if (getComputedStyle(el).cursor === 'pointer') { el.click(); return true }
    el = el.parentElement
  }
  titleEl.click(); return true
})
console.log('[clicked]', clicked)
await page.waitForTimeout(9000)
console.log('[editor-url]', page.url())
await page.screenshot({ path: SP + 'canvas-dark.png' })
const dom = await page.evaluate(() => {
  const n = (s) => document.querySelectorAll(s).length
  return { rfNodes: n('.react-flow__node'), rfEdges: n('.react-flow__edge'), svg: n('svg'), bg: getComputedStyle(document.body).backgroundColor }
})
console.log('[canvas-dom]', JSON.stringify(dom))

await browser.close()
