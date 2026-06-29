import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const SP='C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/'
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1600,height:1000}})
const p=await c.newPage()
await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{})
for(let i=0;i<30;i++){if(await p.evaluate(()=>[...document.querySelectorAll('button')].some(b=>/Applications/i.test(b.getAttribute('aria-label')||'')))) break;await p.waitForTimeout(1000)}
await p.waitForTimeout(2500)
await p.screenshot({path:SP+'verify2-dash.png'})
// open launcher, count pinned
await p.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(e=>/Applications/i.test(e.getAttribute('aria-label')||''));if(b)b.click()})
await p.waitForTimeout(2500)
const counts=await p.evaluate(()=>({pinToSidebar:document.querySelectorAll('button[title="Pin to sidebar"]').length, unpin:document.querySelectorAll('button[title*="Unpin" i], button[title*="Remove" i]').length}))
console.log('[counts]',JSON.stringify(counts))
await b.close()
