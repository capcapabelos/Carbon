import { chromium } from 'playwright'
const AUTH_FILE='C:/tmp/storely-auth.json', SLUG='node-development-2'
const SP='C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/'
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader']})
const c=await b.newContext({storageState:AUTH_FILE,viewport:{width:1600,height:1000}})
const p=await c.newPage()
await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{})
for(let i=0;i<30;i++){if(await p.evaluate(()=>Array.from(document.querySelectorAll('button')).some(b=>/Applications/i.test(b.getAttribute('aria-label')||'')))) break;await p.waitForTimeout(1000)}
await p.waitForTimeout(2500)
await p.screenshot({path:SP+'verify-sidebar.png'})
const side=await p.evaluate(()=>Array.from(document.querySelectorAll('button,a')).map(e=>e.getAttribute('aria-label')||e.getAttribute('title')).filter(Boolean).slice(0,40))
console.log('[sidebar]',JSON.stringify(side))
await b.close()
