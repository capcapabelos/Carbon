import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const FAVS=["dashboards","data-connection","training-studio","pipelines","map"]
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1600,height:1000}})
await c.addInitScript((f)=>{try{localStorage.setItem('darkMode','true');localStorage.setItem('ws_app_favorites',JSON.stringify(f))}catch(e){}},FAVS)
const p=await c.newPage()
await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{})
await p.waitForFunction(()=>[...document.querySelectorAll('button')].some(e=>/^fighter_jets/i.test((e.textContent||'').trim())),{timeout:45000}).catch(()=>{})
await p.evaluate(()=>{const x=[...document.querySelectorAll('button')].find(e=>/^fighter_jets/i.test((e.textContent||'').trim()));if(x)x.click()})
await p.waitForFunction(()=>/SQL console/i.test(document.body.innerText),{timeout:45000}).catch(()=>{})
await p.waitForTimeout(1500)
const click=()=>p.evaluate(()=>{const e=[...document.querySelectorAll('button,div,span')].find(x=>/^SQL console$/i.test((x.textContent||'').trim()));if(e)e.click()})
await click(); await p.waitForFunction(()=>document.querySelectorAll('.monaco-editor').length>0,{timeout:10000}).catch(()=>{})
console.log('[after-open] monaco=',await p.evaluate(()=>document.querySelectorAll('.monaco-editor').length))
await p.waitForTimeout(500)
await click(); await p.waitForTimeout(1000)
console.log('[after-2nd-click] monaco=',await p.evaluate(()=>document.querySelectorAll('.monaco-editor').length))
await b.close()
