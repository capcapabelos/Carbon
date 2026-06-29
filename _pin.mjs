import { chromium } from 'playwright'
const AUTH_FILE = 'C:/tmp/storely-auth.json'
const SP = 'C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/'
const SLUG = 'node-development-2'
const DO_PIN = process.env.DO_PIN === '1'
const TARGETS = ['Dashboard', 'Data Connection', 'Training Studio', 'Pipeline Builder', 'Map']

const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader'] })
const context = await browser.newContext({ storageState: AUTH_FILE, viewport: { width: 1600, height: 1000 } })
const page = await context.newPage()
page.on('pageerror', (e) => console.log('[pageerror]', e.message))

await page.goto(`http://localhost:3000/${SLUG}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
for (let i = 0; i < 30; i++) { if (await page.evaluate(() => Array.from(document.querySelectorAll('button')).some((b) => /Applications/i.test(b.getAttribute('aria-label') || ''))) ) break; await page.waitForTimeout(1000) }
await page.evaluate(() => { const b = Array.from(document.querySelectorAll('button')).find((e) => /Applications/i.test(e.getAttribute('aria-label') || '')); if (b) b.click() })
await page.waitForTimeout(3000)

// Map each "Pin to sidebar" button -> its app name (nearest row heading text).
const mapping = await page.evaluate(() => {
  const pins = Array.from(document.querySelectorAll('button[title="Pin to sidebar"]'))
  return pins.map((btn, idx) => {
    let el = btn
    let name = ''
    for (let i = 0; i < 6 && el; i++) {
      el = el.parentElement
      if (!el) break
      const t = (el.innerText || '').trim()
      if (t && t.length > 2) { name = t.split('\n')[0].trim(); if (name.length > 1) break }
    }
    return { idx, name: name.slice(0, 40), pinned: btn.getAttribute('aria-pressed') }
  })
})
console.log('[mapping]', JSON.stringify(mapping))

if (DO_PIN) {
  for (const t of TARGETS) {
    const res = await page.evaluate((target) => {
      const pins = Array.from(document.querySelectorAll('button[title="Pin to sidebar"]'))
      for (const btn of pins) {
        let el = btn, name = ''
        for (let i = 0; i < 6 && el; i++) { el = el.parentElement; if (el) { const tx = (el.innerText || '').trim(); if (tx) { name = tx.split('\n')[0].trim(); if (name.length > 1) break } } }
        if (name.toLowerCase().startsWith(target.toLowerCase())) { btn.click(); return name }
      }
      return null
    }, t)
    console.log('[pinned]', t, '->', res)
    await page.waitForTimeout(900)
  }
  await page.waitForTimeout(1500)
  await page.screenshot({ path: SP + 'after-pin.png' })
}
await browser.close()
