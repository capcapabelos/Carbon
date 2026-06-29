// One-time auth capture. Opens a real browser window; YOU log in manually
// (Claude never sees your password). Once you reach the dashboard, the script
// saves the authenticated session to C:\tmp\storely-auth.json (outside the
// repo) for the recording script to reuse.

import { chromium } from 'playwright'

const AUTH_FILE = 'C:/tmp/storely-auth.json'
const START = process.env.AUTH_URL || 'http://localhost:3000/sign-in'

const browser = await chromium.launch({ headless: false })
const context = await browser.newContext({ viewport: { width: 1280, height: 860 } })
const page = await context.newPage()

console.log('\n=== LOG IN IN THE WINDOW THAT JUST OPENED ===')
console.log('Waiting until you reach an authenticated page (dashboard)...\n')

await page.goto(START, { waitUntil: 'domcontentloaded' }).catch((e) => console.log('[goto]', e.message))

// Poll until we leave the sign-in / sign-up / bare-root pages.
const deadline = Date.now() + 5 * 60 * 1000
let ok = false
while (Date.now() < deadline) {
  const url = page.url()
  const authed =
    !/\/sign-in|\/sign-up/.test(url) &&
    !/localhost:3000\/?($|\?)/.test(url) &&
    /localhost:3000\/.+/.test(url)
  if (authed) {
    ok = true
    break
  }
  await page.waitForTimeout(1000)
}

if (!ok) {
  console.log('[timeout] Did not detect login within 5 minutes.')
} else {
  // let Clerk settle its session tokens
  await page.waitForTimeout(2500)
  await context.storageState({ path: AUTH_FILE })
  console.log('[saved] session ->', AUTH_FILE)
  console.log('[url]', page.url())
}

await page.waitForTimeout(1500)
await browser.close()
