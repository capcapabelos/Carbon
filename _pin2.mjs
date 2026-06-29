import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const SP='C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/'
// indices from mapping: Dashboard 2, Map 5, Data Connection 7, Pipeline Builder 9, Training Studio 10
const TARGETS=[10,9,7,5,2]
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1600,height:1000}})
const p=await c.newPage()
p.on('request',r=>{const u=r.url();if(/pin|app|launcher|favorit|sidebar|workspace|prefs|settings/i.test(u)&&r.method()!=='GET')console.log('[req]',r.method(),u.replace('http://localhost:3000',''))})
await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{})
for(let i=0;i<30;i++){if(await p.evaluate(()=>[...document.querySelectorAll('button')].some(b=>/Applications/i.test(b.getAttribute('aria-label')||'')))) break;await p.waitForTimeout(1000)}
await p.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(e=>/Applications/i.test(e.getAttribute('aria-label')||''));if(b)b.click()})
await p.waitForTimeout(3000)
for(const idx of TARGETS){
  const star=p.locator('button[title="Pin to sidebar"]').nth(idx)
  await star.scrollIntoViewIfNeeded().catch(()=>{})
  await star.hover({force:true}).catch(()=>{})
  await star.click({force:true}).catch(e=>console.log('[clickerr]',idx,e.message))
  await p.waitForTimeout(1500)
  console.log('[clicked-idx]',idx)
}
await p.waitForTimeout(2000)
const left=await p.evaluate(()=>document.querySelectorAll('button[title="Pin to sidebar"]').length)
console.log('[remaining-pin-buttons]',left)
await b.close()
