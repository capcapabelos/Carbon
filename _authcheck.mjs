import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1200,height:800}})
const p=await c.newPage()
await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:30000}).catch(e=>console.log('[goto]',e.message.split('\n')[0]))
await p.waitForTimeout(4000)
console.log('[final-url]',p.url())
await b.close()
