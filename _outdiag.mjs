import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const FAVS=["dashboards","data-connection","training-studio","pipelines","map"]
const SP='C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/'
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader','--hide-scrollbars']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1600,height:1000}})
await c.addInitScript((f)=>{try{localStorage.setItem('darkMode','true');localStorage.setItem('ws_app_favorites',JSON.stringify(f))}catch(e){}},FAVS)
const p=await c.newPage()
p.on('console',m=>{const t=m.text();if(/error|cannot|undefined|null|fail/i.test(t))console.log('[cerr]',t.slice(0,160))})
p.on('pageerror',e=>console.log('[pageerr]',e.message.split('\n')[0]))
await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{})
await p.waitForFunction(()=>[...document.querySelectorAll('button')].some(e=>/^fighter_jets/i.test((e.textContent||'').trim())),{timeout:45000}).catch(()=>{})
await p.evaluate(()=>{const x=[...document.querySelectorAll('button')].find(e=>/^fighter_jets/i.test((e.textContent||'').trim()));if(x)x.click()})
await p.waitForFunction(()=>/Showing\s+[1-9]/.test(document.body.innerText)&&!/Loading dataset/i.test(document.body.innerText),{timeout:40000}).catch(()=>{})
await p.waitForTimeout(1500)
await p.evaluate(()=>{const e=[...document.querySelectorAll('button,div,span')].find(x=>/^SQL console$/i.test((x.textContent||'').trim()));if(e)e.click()})
await p.waitForFunction(()=>document.querySelectorAll('.monaco-editor').length>0,{timeout:10000}).catch(()=>{})
await p.waitForTimeout(2000)
const info=await p.evaluate(()=>{
  const hasResults=/Run a SQL query|Results/i.test(document.body.innerText)
  const ed=document.querySelector('.monaco-editor')
  const edRect=ed?ed.getBoundingClientRect():null
  // find the console panel (ancestor of monaco that is tall)
  return {hasResults, editorW: edRect?Math.round(edRect.width):null, editorRight: edRect?Math.round(edRect.right):null, vw: window.innerWidth}
})
console.log('[out]',JSON.stringify(info))
await p.screenshot({path:SP+'fj-console.png'})
await b.close()
