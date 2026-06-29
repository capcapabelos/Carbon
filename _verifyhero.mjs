import { chromium } from 'playwright'
const SP='C:/Users/PC/AppData/Local/Temp/claude/C--Karma/b6d3a993-2db6-49e2-a7ac-e81dac2c0c7f/scratchpad/hero/'
const b=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader','--autoplay-policy=no-user-gesture-required']})
const p=await (await b.newContext({viewport:{width:1366,height:768}})).newPage()
await p.goto('http://localhost:3000/',{waitUntil:'domcontentloaded',timeout:60000}).catch(e=>console.log('[goto]',e.message))
await p.waitForTimeout(6000)
for(const t of [1,7,12]){
  await p.evaluate((tt)=>{const v=document.querySelector('video');if(v){v.pause();v.currentTime=tt}},t)
  await p.waitForTimeout(1500)
  try{ await p.screenshot({path:SP+`hero_at_${t}.png`,timeout:8000}) ; console.log('[shot]',t) }
  catch(e){ console.log('[shot-fail]',t,e.message.split('\n')[0]) }
}
await b.close()
