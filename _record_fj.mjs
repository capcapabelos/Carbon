// ~4s clip: fighter_jets dataset (DARK mode) → open SQL console → start typing
// a query until the clip ends. Sidebar shows pinned favorites.

import { chromium } from 'playwright'
import { readdirSync } from 'fs'

const AUTH = 'C:/tmp/storely-auth.json'
const VID_DIR = process.env.VID_DIR || 'C:/tmp/rec-fj'
const SLUG = 'node-development-2'
const FAVS = ['dashboards', 'data-connection', 'training-studio', 'pipelines', 'map']
const QUERY = 'SELECT manufacturer, role, COUNT(*) AS jets,\n       ROUND(AVG(max_speed_kmh)) AS avg_speed_kmh,\n       MAX(combat_radius_km) AS max_radius_km\nFROM "fighter_jets"\nWHERE max_speed_kmh > 2000\nGROUP BY manufacturer, role\nHAVING COUNT(*) > 1\nORDER BY avg_speed_kmh DESC;'
const TMIN = +(process.env.TYPING_MIN || 8)
const TRAND = +(process.env.TYPING_RAND || 8)
const W = 1920, H = 1200

const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--hide-scrollbars'] })

const openFJ = async (page) => {
  await page.goto(`http://localhost:3000/${SLUG}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
  await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some((e) => /^fighter_jets/i.test((e.textContent || '').trim())), { timeout: 45000 }).catch(() => {})
  await page.evaluate(() => { const x = Array.from(document.querySelectorAll('button')).find((e) => /^fighter_jets/i.test((e.textContent || '').trim())); if (x) x.click() })
  // fighter_jets is postgres-backed and takes ~12-14s to materialize — wait for
  // the grid to actually show rows so the recording has real data on screen.
  await page.waitForFunction(() => {
    const t = document.body.innerText
    return /Showing\s+[1-9]/.test(t) && !/Loading dataset/i.test(t)
  }, { timeout: 40000 }).catch(() => {})
}

const initScript = (favs) => { try { localStorage.setItem('darkMode', 'true'); localStorage.setItem('ws_app_favorites', JSON.stringify(favs)) } catch (e) {} }

// Warm-up (compile + cache; dark mode)
const warm = await browser.newContext({ storageState: AUTH, viewport: { width: W, height: H } })
await warm.addInitScript(initScript, FAVS)
const wp = await warm.newPage(); await openFJ(wp); await wp.waitForTimeout(1500); await warm.close()
console.log('[warmup] done')

// Recording
const context = await browser.newContext({
  storageState: AUTH, viewport: { width: W, height: H }, deviceScaleFactor: 2,
  recordVideo: { dir: VID_DIR, size: { width: W, height: H } },
})
await context.addInitScript(initScript, FAVS)
const page = await context.newPage()
page.on('pageerror', (e) => console.log('[pageerror]', e.message.split('\n')[0]))

const recStart = Date.now()
await openFJ(page)
// Open the SQL console UP FRONT and keep it open — Monaco mounts and the editor
// is cleared BEFORE recording, so the clip begins with the console already open.
const toggleSql = () => page.evaluate(() => { const e = Array.from(document.querySelectorAll('button,div,span')).find((x) => /^SQL console$/i.test((x.textContent || '').trim())); if (e) e.click() })
await toggleSql()
await page.waitForFunction(() => document.querySelectorAll('.monaco-editor').length > 0, { timeout: 10000 }).catch(() => {})
await page.evaluate(() => { try { window.monaco.editor.getModels()[0].setValue('') } catch (e) {} })
await page.locator('.monaco-editor').first().click().catch(() => {})
await page.waitForTimeout(800) // console fully open + settled before the clip starts

const clipStartMs = Date.now()
const tClip = (clipStartMs - recStart) / 1000
const T = () => +((Date.now() - clipStartMs) / 1000).toFixed(2)
console.log('[clipStart]', tClip.toFixed(2))

// tiny beat (console already open, editor empty), then type the query FAST
await page.waitForTimeout(250)
const tTypeStart = T()
await page.evaluate(async ({ q, tmin, trand }) => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const ed = window.monaco && window.monaco.editor.getEditors ? window.monaco.editor.getEditors()[0] : null
  const model = window.monaco.editor.getModels()[0]
  // setValue(slice) each char is fully deterministic (no insert races), so the
  // typed SQL is always correct even at fast cadences.
  for (let i = 1; i <= q.length; i++) {
    model.setValue(q.slice(0, i))
    if (ed) { const ls = q.slice(0, i).split('\n'); ed.setPosition({ lineNumber: ls.length, column: ls[ls.length - 1].length + 1 }) }
    await sleep(tmin + Math.random() * trand)
  }
}, { q: QUERY, tmin: TMIN, trand: TRAND })
const tTypeEnd = T()
await page.waitForTimeout(300)

await context.close()
await browser.close()

const files = readdirSync(VID_DIR).filter((f) => f.endsWith('.webm'))
console.log('[timings]', JSON.stringify({ tClip, tTypeStart, tTypeEnd }))
console.log('[video]', files.map((f) => VID_DIR + '/' + f).join('\n'))
