// Records a polished demo of the "customers" dataset detail view.
// Reuses the saved Clerk session (C:\tmp\storely-auth.json). Outputs a WebM
// into the videos dir; convert to MP4 afterwards with ffmpeg.

import { chromium } from 'playwright'
import { readdirSync } from 'fs'

const AUTH_FILE = 'C:/tmp/storely-auth.json'
const VID_DIR = 'C:/tmp/storely-rec'
const SLUG = 'node-development-2'

const W = 1920
const H = 1200

const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] })

const openCustomers = async (page) => {
  await page.goto(`http://localhost:3000/${SLUG}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => console.log('[goto]', e.message))
  // wait until the Recent button exists (dashboard truly rendered, not splash)
  await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(
    (e) => /^customers/i.test((e.textContent || '').trim()) && /first project/i.test(e.textContent || '')
  ), { timeout: 45000 }).catch(() => console.log('[warn] recent button not found'))
  await page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('button')).find(
      (e) => /^customers/i.test((e.textContent || '').trim()) && /first project/i.test(e.textContent || '')
    )
    if (b) b.click()
  })
  // wait for the actual grid (column headers present)
  await page.waitForFunction(() => /customer_id/.test(document.body.innerText) && /registration_date/.test(document.body.innerText), { timeout: 45000 }).catch(() => console.log('[warn] grid not detected'))
}

// 0) WARM-UP pass (no recording) — triggers Turbopack compile + caches the
//    route so the recorded pass has no "Compiling…" splash.
const warm = await browser.newContext({ storageState: AUTH_FILE, viewport: { width: W, height: H } })
const wp = await warm.newPage()
await openCustomers(wp)
await wp.waitForTimeout(1500)
await warm.close()
console.log('[warmup] done')

// 1) RECORDING pass.
const context = await browser.newContext({
  storageState: AUTH_FILE,
  viewport: { width: W, height: H },
  deviceScaleFactor: 2,
  recordVideo: { dir: VID_DIR, size: { width: W, height: H } },
})
const page = await context.newPage()
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
const recStart = Date.now()
await openCustomers(page)
await page.waitForTimeout(1200)
const offset = (Date.now() - recStart) / 1000
console.log('[offset]', offset.toFixed(2)) // seconds of boot splash to trim off the front

// Smooth easing scroll helpers, run inside the page for buttery motion.
const ease = `
function easeInOut(t){return t<0.5?2*t*t:1-Math.pow(-2*t+2,2)/2}
function findScroller(vertical){
  let best=null,bestVal=0
  for(const el of document.querySelectorAll('*')){
    const s=vertical?el.scrollHeight-el.clientHeight:el.scrollWidth-el.clientWidth
    const cs=getComputedStyle(el)
    const ov=vertical?cs.overflowY:cs.overflowX
    if(s>bestVal && (ov==='auto'||ov==='scroll') && el.clientHeight>200){bestVal=s;best=el}
  }
  return best
}
function animate(el,prop,to,dur){return new Promise(res=>{
  const from=el[prop];const t0=performance.now()
  function step(now){const k=Math.min(1,(now-t0)/dur);el[prop]=from+(to-from)*easeInOut(k);if(k<1)requestAnimationFrame(step);else res()}
  requestAnimationFrame(step)
})}
`

// Cinematic sequence (~14s): hold → scroll down → back → reveal columns → back.
await page.evaluate(`(async()=>{${ease}
  const v=findScroller(true), h=findScroller(false);
  const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
  await sleep(600);
  if(v){ await animate(v,'scrollTop',(v.scrollHeight-v.clientHeight)*0.72,5000); await sleep(800); await animate(v,'scrollTop',0,2200); }
  await sleep(500);
  if(h){ await animate(h,'scrollLeft',(h.scrollWidth-h.clientWidth),3000); await sleep(700); await animate(h,'scrollLeft',0,2200); }
  await sleep(600);
})()`)

await context.close() // flush the video
await browser.close()

const files = readdirSync(VID_DIR).filter((f) => f.endsWith('.webm'))
console.log('[video]', files.map((f) => VID_DIR + '/' + f).join('\n'))
