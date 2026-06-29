import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const FAVS=["dashboards","data-connection","training-studio","pipelines","map"]
const SP='C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/'
const QUERY='SELECT country, COUNT(*) AS total\nFROM "customers"\nGROUP BY country\nORDER BY total DESC;'
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1600,height:1000}})
await c.addInitScript((f)=>localStorage.setItem('ws_app_favorites',JSON.stringify(f)),FAVS)
const p=await c.newPage()
const open=async()=>{await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{});await p.waitForFunction(()=>[...document.querySelectorAll('button')].some(e=>/^customers/i.test((e.textContent||'').trim())&&/first project/i.test(e.textContent||'')),{timeout:45000}).catch(()=>{});await p.evaluate(()=>{const x=[...document.querySelectorAll('button')].find(e=>/^customers/i.test((e.textContent||'').trim())&&/first project/i.test(e.textContent||''));if(x)x.click()});await p.waitForFunction(()=>/customer_id/.test(document.body.innerText),{timeout:45000}).catch(()=>{})}
await open(); await p.waitForTimeout(2000)
await p.evaluate(()=>{const e=[...document.querySelectorAll('button,div,span')].find(x=>/^SQL console$/i.test((x.textContent||'').trim()));if(e)e.click()})
await p.waitForFunction(()=>document.querySelectorAll('.monaco-editor').length>0,{timeout:10000}).catch(()=>{})
await p.waitForTimeout(600)
// type via monaco API, char by char
await p.evaluate(async(q)=>{
  const sleep=(ms)=>new Promise(r=>setTimeout(r,ms))
  const ed=window.monaco&&window.monaco.editor.getEditors?window.monaco.editor.getEditors()[0]:null
  const model=window.monaco.editor.getModels()[0]
  for(let i=1;i<=q.length;i++){model.setValue(q.slice(0,i));if(ed){const ls=q.slice(0,i).split('\n');ed.setPosition({lineNumber:ls.length,column:ls[ls.length-1].length+1})}await sleep(30)}
},QUERY)
const val=await p.evaluate(()=>window.monaco.editor.getModels().map(m=>m.getValue()))
console.log('[editor-value]',JSON.stringify(val))
await p.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(x=>/^\s*▶?\s*Run\s*$/i.test((x.textContent||'').trim()));if(b)b.click()})
await p.waitForTimeout(4500)
await p.screenshot({path:SP+'sqltest.png'})
const diag=await p.evaluate(()=>({err:/syntax error|error/i.test(document.body.innerText)?(document.body.innerText.match(/[^\n]*error[^\n]*/i)||[''])[0].slice(0,80):'none', rightRows:document.querySelectorAll('tr').length}))
console.log('[diag]',JSON.stringify(diag))
await b.close()
