import { chromium } from 'playwright'
const AUTH='C:/tmp/storely-auth.json', SLUG='node-development-2'
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader']})
const c=await b.newContext({storageState:AUTH,viewport:{width:1600,height:1000}})
const p=await c.newPage()
await p.goto(`http://localhost:3000/${SLUG}/dashboard`,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{})
for(let i=0;i<30;i++){if(await p.evaluate(()=>[...document.querySelectorAll('button')].some(b=>/Applications/i.test(b.getAttribute('aria-label')||'')))) break;await p.waitForTimeout(1000)}
await p.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(e=>/Applications/i.test(e.getAttribute('aria-label')||''));if(b)b.click()})
await p.waitForTimeout(2500)
const before=await p.evaluate(()=>Object.keys(localStorage))
// start logging requests now
const reqs=[]
p.on('request',r=>{if(r.method()!=='GET')reqs.push(r.method()+' '+r.url())})
p.on('response',async r=>{if(r.request().method()!=='GET'&&/localhost:3000\/api|supabase|graphql|rpc/i.test(r.url()))console.log('[resp]',r.status(),r.request().method(),r.url().replace('http://localhost:3000','').slice(0,80))})
await p.locator('button[title="Pin to sidebar"]').nth(2).click({force:true}).catch(e=>console.log('[err]',e.message))
await p.waitForTimeout(3500)
const after=await p.evaluate(()=>{const o={};for(const k of Object.keys(localStorage)){o[k]=String(localStorage.getItem(k)).slice(0,60)}return o})
console.log('[reqs-nonGET]',JSON.stringify(reqs.slice(0,15)))
console.log('[ls-new-keys]',JSON.stringify(Object.keys(after).filter(k=>!before.includes(k))))
console.log('[ls-pin-ish]',JSON.stringify(Object.entries(after).filter(([k,v])=>/pin|app|sidebar|fav|launcher/i.test(k+v))))
await b.close()
