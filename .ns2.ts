import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
const f = readFileSync('C:/storelyAI/.env.local','utf-8');
const g=(k:string)=>{const l=f.split('\n').find(x=>x.startsWith(k+'='));return l?l.slice(k.length+1).trim().replace(/^["']|["']$/g,''):''};
const b64=(o:unknown)=>Buffer.from(JSON.stringify(o)).toString('base64url');
const now=Math.floor(Date.now()/1000);
const h=b64({alg:'HS256',typ:'JWT'}), p=b64({workspace_id:'cccc70a5-26ff-412a-ba92-99970b49c341',sub:'ns',iat:now,exp:now+300});
const jwt=`${h}.${p}.${createHmac('sha256',g('DUCK_JWT_SECRET')).update(`${h}.${p}`).digest('base64url')}`;
const U=g('DUCK_SERVER_URL'), H={Authorization:`Bearer ${jwt}`,'Content-Type':'application/json'};
const q=async(sql:string)=>{const r=await fetch(`${U}/query`,{method:'POST',headers:H,body:JSON.stringify({sql})});return {s:r.status,t:(await r.text()).slice(0,260)};};
(async()=>{
  // La tabla que ESCRIBIO el writer hace un rato, en main.test
  let r=await q(`SELECT count(*) n FROM lake."main.test".ds_probefinal`);
  console.log(`① lake."main.test".ds_probefinal → ${r.s}\n   ${r.t}\n`);
  // Y una de main.default (el namespace de PROD)
  r=await q(`SHOW ALL TABLES`);
  console.log(`② SHOW ALL TABLES → ${r.s}\n   ${r.t}`);
})();
