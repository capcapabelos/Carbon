import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const FAVS=["dashboards","data-connection","training-studio","pipelines","map"]
const SP='C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/'
const Q = process.env.Q
const tag = process.env.TAG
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
// wait until the Running... button reverts AND results render (give generous time)
await p.waitForTimeout(6000)
const info=await p.evaluate(()=>{
  // results live on the right half (left>900). find horizontal scrollers there
  const cands=[...document.querySelectorAll('*')].filter(el=>{const r=el.getBoundingClientRect();const sx=el.scrollWidth-el.clientWidth;const cs=getComputedStyle(el);return sx>10&&(cs.overflowX==='auto'||cs.overflowX==='scroll')&&r.left>880&&el.clientWidth>200})
  const running=/Running/i.test(document.body.innerText)
  return {running, rightHScrollers:cands.map(el=>({sx:el.scrollWidth-el.clientWidth,left:Math.round(el.getBoundingClientRect().left),w:el.clientWidth,h:el.clientHeight})).sort((a,b)=>b.sx-a.sx).slice(0,4)}
})
console.log('[overflow]',JSON.stringify(info))
await p.screenshot({path:SP+'cols2_'+tag+'.png'})
await b.close()
