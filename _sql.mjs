import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const SP='C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/'
const FAVS=["dashboards","data-connection","training-studio","pipelines","map"]
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1600,height:1000}})
await c.addInitScript((f)=>localStorage.setItem('ws_app_favorites',JSON.stringify(f)),FAVS)
const p=await c.newPage()
const open=async()=>{await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{});await p.waitForFunction(()=>[...document.querySelectorAll('button')].some(e=>/^customers/i.test((e.textContent||'').trim())&&/first project/i.test(e.textContent||'')),{timeout:45000}).catch(()=>{});await p.evaluate(()=>{const x=[...document.querySelectorAll('button')].find(e=>/^customers/i.test((e.textContent||'').trim())&&/first project/i.test(e.textContent||''));if(x)x.click()});await p.waitForFunction(()=>/customer_id/.test(document.body.innerText),{timeout:45000}).catch(()=>{})}
await open()
await p.waitForTimeout(2500)
// find the SQL console trigger
const trig=await p.evaluate(()=>{const els=[...document.querySelectorAll('button,div,span')].filter(e=>/^SQL console$/i.test((e.textContent||'').trim()));return els.map(e=>({tag:e.tagName,cls:(e.className||'').toString().slice(0,40)}))})
console.log('[sql-trigger]',JSON.stringify(trig))
// click it
await p.evaluate(()=>{const e=[...document.querySelectorAll('button,div,span')].find(x=>/^SQL console$/i.test((x.textContent||'').trim()));if(e)e.click()})
await p.waitForTimeout(2500)
await p.screenshot({path:SP+'sql-open.png'})
const editor=await p.evaluate(()=>({textareas:document.querySelectorAll('textarea').length,cm:document.querySelectorAll('.cm-content, .cm-editor').length,monaco:document.querySelectorAll('.monaco-editor').length,ce:document.querySelectorAll('[contenteditable="true"]').length}))
console.log('[editor]',JSON.stringify(editor))
await b.close()
