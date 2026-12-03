import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root='http://127.0.0.1:'+(process.env.PORT||'3000')+'/api';
let cookie='';
// Cookie-aware HTTP helper for the optional real batch runner; it preserves the login cookie between API calls.
async function request(route:string,body?:unknown){
  const r=await fetch(root+route,{method:body===undefined?'GET':'POST',headers:{cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
  const data=await r.json();if(!r.ok)throw new Error(route+' HTTP '+r.status+': '+(data.error||'request failed'));
  if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie')!.split(';')[0];return data;
}
await request('/login',{username:process.env.TEST_USER_A_USERNAME,password:process.env.TEST_USER_A_PASSWORD});
const catalog=await request('/catalog/mock',{});
const batch=await request('/batches',{catalogId:catalog.id,idempotencyKey:'e9a9bcfe-8284-4fe6-bdd0-0b869d14cf60'});
console.log('Batch',batch.id,'Catalog',catalog.id);
const directory=path.resolve('../evidence');await mkdir(directory,{recursive:true});
let previous='';
for(let i=0;i<240;i++){
  const dashboard=await request('/dashboard');const current=dashboard.batches.find((b:any)=>b.id===batch.id);
  const reels=dashboard.reels.filter((r:any)=>r.batch_id===batch.id),jobs=dashboard.jobs.filter((j:any)=>j.batch_id===batch.id);
  const summary=JSON.stringify({batch:current?.status,reels:reels.map((r:any)=>({rank:r.rank,title:r.title,status:r.status,error:r.error})),jobs:jobs.map((j:any)=>({kind:j.kind,status:j.status,error:j.error}))});
  if(summary!==previous){console.log(summary);previous=summary;}
  await writeFile(path.join(directory,'live-batch.json'),JSON.stringify({checkedAt:new Date().toISOString(),batch:current,reels,shots:dashboard.shots.filter((s:any)=>reels.some((r:any)=>r.id===s.reel_id)),jobs,logs:dashboard.logs,budgets:dashboard.budgets},null,2));
  if(jobs.length&&jobs.every((j:any)=>['complete','needs_person'].includes(j.status))){
    console.log('Terminal batch result',JSON.stringify(current));
    if(!current?.assignment_complete)process.exitCode=1;
    break;
  }
  await new Promise(resolve=>setTimeout(resolve,5000));
  if(i===239){console.log('Batch remains active after 20 minutes. State saved in evidence/live-batch.json.');process.exitCode=1;}
}
