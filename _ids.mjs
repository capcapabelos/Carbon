import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const TARGETS=[2,5,7,9,10] // Dashboard, Map, Data Connection, Pipeline Builder, Training Studio
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1600,height:1000}})
const p=await c.newPage()
await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{})
for(let i=0;i<30;i++){if(await p.evaluate(()=>[...document.querySelectorAll('button')].some(b=>/Applications/i.test(b.getAttribute('aria-label')||'')))) break;await p.waitForTimeout(1000)}
await p.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(e=>/Applications/i.test(e.getAttribute('aria-label')||''));if(b)b.click()})
await p.waitForTimeout(2500)
// click highest->lowest to avoid index drift
for(const idx of [...TARGETS].sort((a,b)=>b-a)){
  await p.locator('button[title="Pin to sidebar"]').nth(idx).click({force:true}).catch(()=>{})
  await p.waitForTimeout(500)
}
await p.waitForTimeout(800)
const favs=await p.evaluate(()=>localStorage.getItem('ws_app_favorites'))
console.log('[ws_app_favorites]',favs)
await b.close()
