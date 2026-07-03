import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const FAVS=["dashboards","data-connection","training-studio","pipelines","map"]
const SP='C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/'
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1600,height:1000}})
await c.addInitScript((f)=>{try{localStorage.setItem('darkMode','true');localStorage.setItem('ws_app_favorites',JSON.stringify(f))}catch(e){}},FAVS)
const p=await c.newPage()
await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{})
await p.waitForFunction(()=>[...document.querySelectorAll('button')].some(e=>/^fighter_jets/i.test((e.textContent||'').trim())),{timeout:45000}).catch(()=>{})
await p.evaluate(()=>{const x=[...document.querySelectorAll('button')].find(e=>/^fighter_jets/i.test((e.textContent||'').trim()));if(x)x.click()})
await p.waitForFunction(()=>/\bcolumns\b/i.test(document.body.innerText)&&!/Loading dataset/i.test(document.body.innerText),{timeout:45000}).catch(()=>{})
await p.waitForTimeout(4000)
const info=await p.evaluate(()=>{
  const t=document.body.innerText
  const showing=(t.match(/Showing[^\n]*/)||[''])[0]
  const cols=(t.match(/\d+\s+columns/)||[''])[0]
  const headers=Array.from(document.querySelectorAll('th,[role="columnheader"]')).map(e=>(e.textContent||'').trim().split('\n')[0]).filter(Boolean).slice(0,20)
  return {showing,cols,headers}
})
console.log('[fjcols]',JSON.stringify(info))
await p.screenshot({path:SP+'fj-data.png'})
await b.close()
