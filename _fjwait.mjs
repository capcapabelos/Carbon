import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const FAVS=["dashboards","data-connection","training-studio","pipelines","map"]
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1600,height:1000}})
await c.addInitScript((f)=>{try{localStorage.setItem('darkMode','true');localStorage.setItem('ws_app_favorites',JSON.stringify(f))}catch(e){}},FAVS)
const p=await c.newPage()
p.on('console',m=>{const t=m.text();if(/error|fail|denied|forbidden|401|403|500/i.test(t))console.log('[cerr]',t.slice(0,120))})
await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{})
await p.waitForFunction(()=>[...document.querySelectorAll('button')].some(e=>/^fighter_jets/i.test((e.textContent||'').trim())),{timeout:45000}).catch(()=>{})
await p.evaluate(()=>{const x=[...document.querySelectorAll('button')].find(e=>/^fighter_jets/i.test((e.textContent||'').trim()));if(x)x.click()})
for(let i=0;i<15;i++){
  await p.waitForTimeout(2000)
  const s=await p.evaluate(()=>{const t=document.body.innerText;return {showing:(t.match(/Showing[^\n]*/)||[''])[0],size:(t.match(/Size[\s\S]{0,30}/)||[''])[0].replace(/\n/g,' '),loading:/Loading dataset/i.test(t)}})
  console.log(`[t=${(i+1)*2}s]`,JSON.stringify(s))
  if(/Showing\s+[1-9]/.test(s.showing)) break
}
await b.close()
