import { chromium } from 'playwright'
const SP='C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/hero/'
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader','--autoplay-policy=no-user-gesture-required']})
const ctx=await b.newContext({viewport:{width:1920,height:940}})
// abort font fetches so document.fonts.ready resolves (CSP-blocked gstatic was hanging screenshots)
await ctx.route(/(gstatic|googleapis)\.com|\.(woff2?|ttf)(\?|$)/i, r=>r.abort().catch(()=>{}))
const p=await ctx.newPage()
await p.goto('http://localhost:3000/',{waitUntil:'domcontentloaded',timeout:60000}).catch(e=>console.log('[goto]',e.message))
await p.waitForTimeout(5000)
await p.evaluate(()=>{const v=document.querySelector('video');if(v){v.pause();v.currentTime=7.0}}) // device front-facing
await p.waitForTimeout(1500)
try{ await p.screenshot({path:SP+'crop_check.png',timeout:9000}); console.log('[shot ok]') }catch(e){ console.log('[shot-fail]',e.message.split('\n')[0]) }
await b.close()
