import { chromium } from 'playwright'
const AUTH_FILE = 'C:/tmp/storely-auth.json'
const SLUG = 'node-development-2'
const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader'] })
const context = await browser.newContext({ storageState: AUTH_FILE, viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
await page.goto(`http://localhost:3000/${SLUG}/dashboard`, { waitUntil: 'domcontentloaded' }).catch(() => {})
await page.waitForTimeout(5000)
const ls = await page.evaluate(() => {
  const o = {}
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = String(localStorage.getItem(k)).slice(0, 40) }
  return { keys: o, htmlClass: document.documentElement.className, htmlData: document.documentElement.getAttribute('data-theme') }
})
console.log('[localStorage]', JSON.stringify(ls, null, 1))
// find theme toggle candidates
const toggles = await page.evaluate(() => {
  const els = Array.from(document.querySelectorAll('button, [role="button"], a'))
  return els
    .filter((e) => /theme|dark|light|mode/i.test((e.getAttribute('aria-label') || '') + (e.getAttribute('title') || '') + (e.className || '')))
    .map((e) => ({ tag: e.tagName, aria: e.getAttribute('aria-label'), title: e.getAttribute('title'), cls: (e.className || '').toString().slice(0, 60) }))
    .slice(0, 10)
})
console.log('[toggles]', JSON.stringify(toggles))
await browser.close()
