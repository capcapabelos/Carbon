import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const SP='C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/'
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1600,height:1000}})
const p=await c.newPage()
p.on('console',m=>{if(/pin|sidebar|favorit/i.test(m.text()))console.log('[pageconsole]',m.text())})
await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{})
for(let i=0;i<30;i++){if(await p.evaluate(()=>[...document.querySelectorAll('button')].some(b=>/Applications/i.test(b.getAttribute('aria-label')||'')))) break;await p.waitForTimeout(1000)}
await p.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(e=>/Applications/i.test(e.getAttribute('aria-label')||''));if(b)b.click()})
await p.waitForTimeout(3000)
const pins=await p.evaluate(()=>[...document.querySelectorAll('button[title*="sidebar" i], button[title*="Unpin" i], button[title*="Pin" i]')].map(btn=>{
  let el=btn,name='';for(let i=0;i<6&&el;i++){el=el.parentElement;if(el){const t=(el.innerText||'').trim();if(t){name=t.split('\n')[0].trim();if(name.length>1)break}}}
  // capture svg fill / class to detect active
  const svg=btn.querySelector('svg');const cls=(btn.className||'')+ ' '+(svg?svg.getAttribute('class')||'':'')
  return {name:name.slice(0,24),title:btn.getAttribute('title'),pressed:btn.getAttribute('aria-pressed'),cls:cls.slice(0,50)}
}))
console.log('[pins]',JSON.stringify(pins))
await b.close()
