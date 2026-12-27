// node pics.mjs <before|after> <webPort> <apiPort> <steps module> <out dir>
import {chromium,request} from '@playwright/test';import fs from 'fs';
const [,,tag,wp,ap,mod,out]=process.argv;const WEB='http://localhost:'+wp,API='http://localhost:'+ap;fs.mkdirSync(out,{recursive:true});
const e=process.env;const b=await chromium.launch();
async function open(kind,width,height){
 const c=await request.newContext({baseURL:API,extraHTTPHeaders:{Origin:WEB}});
 const r=kind==='admin'?await c.post('/auth/login',{data:{username:e.SEED_ADMIN_USERNAME,password:e.SEED_ADMIN_PASSWORD}}):await c.post('/auth/staff/login',{data:{username:e.SEED_STAFF_USERNAME,password:e.SEED_STAFF_PASSWORD,deviceId:'setup-device-1'}});
 if(!r.ok())throw new Error(kind+' login '+r.status());
 const ctx=await b.newContext({viewport:{width,height},deviceScaleFactor:2,storageState:await c.storageState(),hasTouch:kind!=='admin'});
 if(e.THEME)await ctx.addInitScript(t=>localStorage.setItem('ucm.theme.v1',t),e.THEME);
 return ctx.newPage();}
const steps=(await import(mod)).default;
for(const s of steps){if(s.only&&s.only!==tag)continue;try{const p=await open(s.as,s.w??1180,s.h??734);
 if(s.init)await p.addInitScript(s.init);await p.goto(WEB+s.url);await p.waitForTimeout(1500);if(s.do)await s.do(p,tag);await p.waitForTimeout(500);
 const f=out+'/'+s.id+'-'+tag+'.png';const l=s.clip&&s.clip(p,tag);
 if(l){const r=await l.boundingBox(),q=16;await p.screenshot({path:f,clip:{x:Math.max(0,r.x-q),y:Math.max(0,r.y-q),width:Math.min((s.w??1180)-Math.max(0,r.x-q),r.width+2*q),height:Math.min((s.h??734)-Math.max(0,r.y-q),r.height+2*q)}})}
 else await p.screenshot({path:f,fullPage:!!s.full});await p.context().close()}catch(x){console.log(tag,s.id,'ERR',x.message.split('\n')[0])}}
await b.close();
