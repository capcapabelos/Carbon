import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const SP='C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/'
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1600,height:1000}})
await c.addInitScript(()=>{try{localStorage.setItem('darkMode','true')}catch(e){}})
const p=await c.newPage()
p.on('pageerror',e=>console.log('[pageerror]',e.message.split('\n')[0]))
await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(e=>console.log('[goto]',e.message.split('\n')[0]))
await p.waitForTimeout(6000)
console.log('[url]',p.url())
console.log('[bodyBg]',await p.evaluate(()=>getComputedStyle(document.body).backgroundColor))
// all recent buttons
const recents=await p.evaluate(()=>Array.from(document.querySelectorAll('button')).map(e=>(e.textContent||'').trim()).filter(t=>t&&t.length<80).slice(0,40))
console.log('[recents]',JSON.stringify(recents))
await p.screenshot({path:SP+'recon-dash.png'})
await b.close()
