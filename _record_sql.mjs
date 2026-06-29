// ~30s demo: scroll rows → pop SQL console → type query (Monaco API, clean) →
// Run → results → scroll results & columns. Sidebar shows pinned favorites.

import { chromium } from 'playwright'
import { readdirSync } from 'fs'

const AUTH = 'C:/tmp/storely-auth.json'
const VID_DIR = process.env.VID_DIR || 'C:/tmp/storely-rec-sql'
const SLUG = 'node-development-2'
// Typing cadence (ms per char ≈ TMIN .. TMIN+TRAND). Lower = faster typing.
const TMIN = +(process.env.TYPING_MIN || 14)
const TRAND = +(process.env.TYPING_RAND || 14)
const FAVS = ['dashboards', 'data-connection', 'training-studio', 'pipelines', 'map']
// Multi-column output so the results panel overflows horizontally → the
// post-execution scroll reveals the OUTPUT COLUMNS (not rows).
const QUERY = 'SELECT *\nFROM "customers"\nORDER BY registration_date DESC;'
const W = 1920, H = 1200

const helpers = `
function easeInOut(t){return t<0.5?2*t*t:1-Math.pow(-2*t+2,2)/2}
function findScroller(vertical){let best=null,bestVal=0;for(const el of document.querySelectorAll('*')){const s=vertical?el.scrollHeight-el.clientHeight:el.scrollWidth-el.clientWidth;const cs=getComputedStyle(el);const ov=vertical?cs.overflowY:cs.overflowX;if(s>bestVal&&(ov==='auto'||ov==='scroll')&&el.clientHeight>180){bestVal=s;best=el}}return best}
function findScrollerByText(kw){let best=null,bestVal=0;for(const el of document.querySelectorAll('*')){const s=el.scrollHeight-el.clientHeight;const cs=getComputedStyle(el);if(s>bestVal&&(cs.overflowY==='auto'||cs.overflowY==='scroll')&&el.clientHeight>120&&(el.innerText||'').includes(kw)){bestVal=s;best=el}}return best}
function animate(el,prop,to,dur){return new Promise(res=>{const from=el[prop];const t0=performance.now();function step(now){const k=Math.min(1,(now-t0)/dur);el[prop]=from+(to-from)*easeInOut(k);if(k<1)requestAnimationFrame(step);else res()}requestAnimationFrame(step)})}
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
`

const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] })

const openCustomers = async (page) => {
  await page.goto(`http://localhost:3000/${SLUG}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
  await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some((e) => /^customers/i.test((e.textContent || '').trim()) && /first project/i.test(e.textContent || '')), { timeout: 45000 }).catch(() => {})
  await page.evaluate(() => { const b = Array.from(document.querySelectorAll('button')).find((e) => /^customers/i.test((e.textContent || '').trim()) && /first project/i.test(e.textContent || '')); if (b) b.click() })
  await page.waitForFunction(() => /customer_id/.test(document.body.innerText), { timeout: 45000 }).catch(() => {})
}

// Warm-up
const warm = await browser.newContext({ storageState: AUTH, viewport: { width: W, height: H } })
await warm.addInitScript((f) => localStorage.setItem('ws_app_favorites', JSON.stringify(f)), FAVS)
const wp = await warm.newPage(); await openCustomers(wp); await wp.waitForTimeout(1200); await warm.close()
console.log('[warmup] done')

// Recording
const context = await browser.newContext({
  storageState: AUTH, viewport: { width: W, height: H }, deviceScaleFactor: 2,
  recordVideo: { dir: VID_DIR, size: { width: W, height: H } },
})
await context.addInitScript((f) => localStorage.setItem('ws_app_favorites', JSON.stringify(f)), FAVS)
const page = await context.newPage()
page.on('pageerror', (e) => console.log('[pageerror]', e.message))

const recStart = Date.now()
await openCustomers(page)
await page.waitForTimeout(1400)
const clipStartMs = Date.now()
const tClip = (clipStartMs - recStart) / 1000
console.log('[clipStart]', tClip.toFixed(2)) // trim the front exactly here → clip second 0

// P1 — ~16s of gentle movement through the dataset rows (fills until the
// SQL console pops at clip-second 17).
await page.evaluate(`(async()=>{${helpers}
  const v=findScroller(true); if(!v) return;
  const max=v.scrollHeight-v.clientHeight;
  await sleep(500);
  await animate(v,'scrollTop',max*0.72,5200);
  await sleep(900); await animate(v,'scrollTop',0,4200);
  await sleep(700); await animate(v,'scrollTop',max*0.45,3200);
  await sleep(500); await animate(v,'scrollTop',0,2200);
})()`)

// Sync: hold until exactly 17.0s into the clip, then pop the console.
const POP_AT = 17.0
while (Date.now() - clipStartMs < POP_AT * 1000) await page.waitForTimeout(80)
console.log('[popAt]', ((Date.now() - clipStartMs) / 1000).toFixed(2))

const T = () => +((Date.now() - clipStartMs) / 1000).toFixed(2) // clip-relative seconds

// P2 — pop SQL console
await page.evaluate(() => { const e = Array.from(document.querySelectorAll('button,div,span')).find((x) => /^SQL console$/i.test((x.textContent || '').trim())); if (e) e.click() })
await page.waitForFunction(() => document.querySelectorAll('.monaco-editor').length > 0, { timeout: 10000 }).catch(() => {})
const tOpen = T() // SQL console (Monaco) visible
await page.waitForTimeout(220)
await page.locator('.monaco-editor').first().click().catch(() => {})

// P3 — type the query via the Monaco API (clean) — FAST cadence
const tTypeStart = T()
await page.evaluate(async ({ q, tmin, trand }) => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const ed = window.monaco && window.monaco.editor.getEditors ? window.monaco.editor.getEditors()[0] : null
  const model = window.monaco.editor.getModels()[0]
  for (let i = 1; i <= q.length; i++) {
    model.setValue(q.slice(0, i))
    if (ed) { const ls = q.slice(0, i).split('\n'); ed.setPosition({ lineNumber: ls.length, column: ls[ls.length - 1].length + 1 }) }
    await sleep(tmin + Math.random() * trand)
  }
}, { q: QUERY, tmin: TMIN, trand: TRAND })
const tTypeEnd = T()
await page.waitForTimeout(280) // brief beat before executing

// P4 — execute
const tRun = T()
await page.evaluate(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => /^\s*▶?\s*Run\s*$/i.test((x.textContent || '').trim())); if (b) b.click() })
// wait for the RESULTS to actually render (footer "N rows · Xms"), not the
// dataset's "Showing 30 rows" header.
await page.waitForFunction(() => !/Running/i.test(document.body.innerText) && /\d+\s*rows\s*·/i.test(document.body.innerText), { timeout: 15000 }).catch(() => {})
const tResults = T()
await page.waitForTimeout(700)

// P5 — scroll the OUTPUT COLUMNS: horizontal scroll of the results panel
// (right side) to reveal the columns that overflow, then back, then out again.
const tScroll = T()
await page.evaluate(`(async()=>{${helpers}
  function findResH(){let best=null,bv=0;for(const el of document.querySelectorAll('*')){const sx=el.scrollWidth-el.clientWidth;const cs=getComputedStyle(el);const r=el.getBoundingClientRect();if(sx>bv&&(cs.overflowX==='auto'||cs.overflowX==='scroll')&&r.left>880&&el.clientWidth>200){bv=sx;best=el}}return best}
  const h=findResH(); if(!h) return;
  const max=h.scrollWidth-h.clientWidth;
  await sleep(500);
  await animate(h,'scrollLeft',max,2400);
  await sleep(800); await animate(h,'scrollLeft',0,2000);
  await sleep(500); await animate(h,'scrollLeft',max,1800);
})()`)
await page.waitForTimeout(700)

await context.close()
await browser.close()

const files = readdirSync(VID_DIR).filter((f) => f.endsWith('.webm'))
console.log('[timings]', JSON.stringify({ tClip, tOpen, tTypeStart, tTypeEnd, tRun, tResults, tScroll, TMIN, TRAND }))
console.log('[video]', files.map((f) => VID_DIR + '/' + f).join('\n'))
