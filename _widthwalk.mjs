import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const FAVS=["dashboards","data-connection","training-studio","pipelines","map"]
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader','--hide-scrollbars']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1600,height:1000}})
await c.addInitScript((f)=>{try{localStorage.setItem('darkMode','true');localStorage.setItem('ws_app_favorites',JSON.stringify(f))}catch(e){}},FAVS)
const p=await c.newPage()
await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{})
await p.waitForFunction(()=>[...document.querySelectorAll('button')].some(e=>/^fighter_jets/i.test((e.textContent||'').trim())),{timeout:45000}).catch(()=>{})
await p.evaluate(()=>{const x=[...document.querySelectorAll('button')].find(e=>/^fighter_jets/i.test((e.textContent||'').trim()));if(x)x.click()})
await p.waitForFunction(()=>/Showing\s+[1-9]/.test(document.body.innerText)&&!/Loading dataset/i.test(document.body.innerText),{timeout:40000}).catch(()=>{})
await p.waitForTimeout(1500)
await p.evaluate(()=>{const e=[...document.querySelectorAll('button,div,span')].find(x=>/^SQL console$/i.test((x.textContent||'').trim()));if(e)e.click()})
await p.waitForFunction(()=>document.querySelectorAll('.monaco-editor').length>0,{timeout:10000}).catch(()=>{})
await p.waitForTimeout(1500)
const walk=await p.evaluate(()=>{
  let el=document.querySelector('.monaco-editor')
  const out=[]
  for(let i=0;i<14&&el&&el!==document.body;i++){
    const cs=getComputedStyle(el)
    out.push({tag:el.tagName,cls:(el.className||'').toString().slice(0,32),cw:el.clientWidth,sw:el.scrollWidth,ov:cs.overflowX,mw:cs.minWidth,flex:cs.flex,pos:cs.position})
    el=el.parentElement
  }
  out.push({tag:'BODY',cw:document.body.clientWidth,sw:document.body.scrollWidth})
  return out
})
console.log('[walk]')
walk.forEach((n,i)=>console.log(i, n.tag, 'cw='+n.cw, 'sw='+n.sw, 'ovX='+n.ov, 'minW='+n.mw, 'flex='+(n.flex||'').slice(0,18), 'cls='+(n.cls||'')))
await b.close()
