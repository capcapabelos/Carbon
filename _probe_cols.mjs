import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const FAVS=["dashboards","data-connection","training-studio","pipelines","map"]
const SP='C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/'
const Q = process.env.Q || 'SELECT * FROM "customers" ORDER BY registration_date DESC;'
const tag = process.env.TAG || 'star'
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1920,height:1200},deviceScaleFactor:1})
await c.addInitScript((f)=>localStorage.setItem('ws_app_favorites',JSON.stringify(f)),FAVS)
const p=await c.newPage()
const open=async()=>{await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{});await p.waitForFunction(()=>[...document.querySelectorAll('button')].some(e=>/^customers/i.test((e.textContent||'').trim())&&/first project/i.test(e.textContent||'')),{timeout:45000}).catch(()=>{});await p.evaluate(()=>{const x=[...document.querySelectorAll('button')].find(e=>/^customers/i.test((e.textContent||'').trim())&&/first project/i.test(e.textContent||''));if(x)x.click()});await p.waitForFunction(()=>/customer_id/.test(document.body.innerText),{timeout:45000}).catch(()=>{})}
await open(); await p.waitForTimeout(2000)
await p.evaluate(()=>{const e=[...document.querySelectorAll('button,div,span')].find(x=>/^SQL console$/i.test((x.textContent||'').trim()));if(e)e.click()})
await p.waitForFunction(()=>document.querySelectorAll('.monaco-editor').length>0,{timeout:10000}).catch(()=>{})
await p.waitForTimeout(700)
await p.evaluate((q)=>{const m=window.monaco.editor.getModels()[0];m.setValue(q)},Q)
await p.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(x=>/^\s*▶?\s*Run\s*$/i.test((x.textContent||'').trim()));if(b)b.click()})
await p.waitForFunction(()=>/\b\d+\s+rows\b/i.test(document.body.innerText),{timeout:15000}).catch(()=>{})
await p.waitForTimeout(1500)
// find a horizontal scroller inside the results area (contains a result header like 'email' or 'first_name')
const info=await p.evaluate(()=>{
  let best=null,bestVal=0
  for(const el of document.querySelectorAll('*')){
    const sx=el.scrollWidth-el.clientWidth; const cs=getComputedStyle(el)
    if(sx>bestVal && (cs.overflowX==='auto'||cs.overflowX==='scroll') && el.clientWidth>200){bestVal=sx;best=el}
  }
  // also report the rightmost results scroller specifically (right half of screen)
  const cands=[...document.querySelectorAll('*')].filter(el=>{const r=el.getBoundingClientRect();const sx=el.scrollWidth-el.clientWidth;const cs=getComputedStyle(el);return sx>10&&(cs.overflowX==='auto'||cs.overflowX==='scroll')&&r.left>800})
  return {maxHScrollPx:bestVal, rightSideHScrollers:cands.map(el=>({sx:el.scrollWidth-el.clientWidth,left:Math.round(el.getBoundingClientRect().left),w:el.clientWidth}))}
})
console.log('[overflow]',JSON.stringify(info))
await p.screenshot({path:SP+'cols_'+tag+'.png'})
await b.close()
