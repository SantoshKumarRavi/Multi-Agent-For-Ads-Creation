import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Integration test launches the real Nest server against its isolated test database and exercises cookie-scoped routes.
test('HTTP sessions isolate catalogs and repeated batch requests create one job',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'grapes-api-'));
  const port=21000+Math.floor(Math.random()*20000);
  const child=spawn(process.execPath,['--import','tsx','src/main.ts'],{cwd:process.cwd(),env:{...process.env,NODE_ENV:'test',DATABASE_URL:'',FREE_TIER_CONFIRMED:'true',MEDIA_DIR:path.join(dir,'media'),PORT:String(port),WORKER_ENABLED:'false'},stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
  const root=`http://127.0.0.1:${port}/api`;
  try {
    let ready=false;
    for(let i=0;i<300;i++){try{const r=await fetch(root+'/health');if(r.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,150));}
    assert.ok(ready,output);
    async function register(username:string){const r=await fetch(root+'/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username,password:'password-test-123',brand:username})});assert.equal(r.status,200);return r.headers.get('set-cookie')!.split(';')[0];}
    const a=await register('http_brand_a'),b=await register('http_brand_b');
    const login=await fetch(root+'/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'http_brand_a',password:'password-test-123',brand:''})});
    assert.equal(login.status,200);
    const current=await fetch(root+'/me',{headers:{cookie:login.headers.get('set-cookie')!.split(';')[0]}});
    assert.equal((await current.json() as any).username,'http_brand_a');
    const csv='id,title,price,image_url,currency\n'+Array.from({length:5},(_,i)=>`${i},Product ${i},10,https://example.com/${i}.jpg,USD`).join('\n');
    const request=(url:string,cookie:string,body?:unknown)=>fetch(root+url,{method:body?'POST':'GET',headers:{cookie,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
    assert.equal((await (await request('/me',a)).json() as any).canManageBudget,true);
    assert.equal((await (await request('/me',b)).json() as any).canManageBudget,true);
    assert.equal((await request('/budget/limits',b,{scope:'shared',seconds:40,credits:8})).status,200);
    assert.equal((await request('/budget/limits',b,{scope:'brand',seconds:30,credits:6})).status,200);
    const ownBudgets=(await (await request('/dashboard',b)).json() as any).budgets;
    const otherBudgets=(await (await request('/dashboard',a)).json() as any).budgets;
    assert.equal(Number(ownBudgets.find((x:any)=>x.scope==='brand').seconds_limit),30);
    assert.equal(Number(otherBudgets.find((x:any)=>x.scope==='brand').seconds_limit),10);
    assert.equal(Number(otherBudgets.find((x:any)=>x.scope!=='brand').seconds_limit),40);
    assert.equal((await request('/budget/limits','',{scope:'shared',seconds:100,credits:10})).status,401);
    const imported=await (await request('/catalog/csv',a,{csv,name:'A catalog'})).json() as any;
    const other=await (await request('/dashboard',b)).json() as any; assert.equal(other.catalogs.length,0);
    const leaked=await (await request(`/catalog/${imported.id}/products`,b)).json() as any;assert.equal(leaked.length,0);
    assert.equal((await request(`/assets/${randomUUID()}`,b)).status,404);
    const key=randomUUID();const results=await Promise.all(Array.from({length:5},()=>request('/batches',a,{catalogId:imported.id,idempotencyKey:key}).then(r=>r.json() as Promise<any>)));
    assert.ok(results.every(x=>x.id===results[0].id));
    const dashboard=await (await request('/dashboard',a)).json() as any;
    assert.equal(dashboard.batches.length,1);assert.equal(dashboard.jobs.length,1);assert.equal(dashboard.logs.length,0);
  } finally {
    child.kill();await new Promise<void>(resolve=>{if(child.exitCode!==null)resolve();else child.once('exit',()=>resolve());});
    await rm(dir,{recursive:true,force:true});
  }
});

test('a paused cloud configuration rejects batch creation before queuing work',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'grapes-paused-api-'));
  const port=21000+Math.floor(Math.random()*10000);
  const child=spawn(process.execPath,['--import','tsx','src/main.ts'],{cwd:process.cwd(),env:{...process.env,NODE_ENV:'test',DATABASE_URL:'',FREE_TIER_CONFIRMED:'false',MEDIA_DIR:path.join(dir,'media'),PORT:String(port),WORKER_ENABLED:'false'},stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
  const root=`http://127.0.0.1:${port}/api`;
  try {
    let ready=false;
    for(let i=0;i<300;i++){try{const r=await fetch(root+'/health');if(r.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,150));}
    assert.ok(ready,output);
    const registration=await fetch(root+'/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'paused_cloud',password:'password-test-123',brand:'Paused cloud'})});
    assert.equal(registration.status,200);const cookie=registration.headers.get('set-cookie')!.split(';')[0];
    const csv='id,title,price,image_url,currency\n1,Product,10,https://example.com/1.jpg,USD';
    const imported=await fetch(root+'/catalog/csv',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({name:'test',csv})});
    const catalog=await imported.json() as any;assert.equal(imported.status,200);
    const response=await fetch(root+'/batches',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({catalogId:catalog.id,idempotencyKey:randomUUID()})});
    assert.equal(response.status,409);
    const dashboard=await(await fetch(root+'/dashboard',{headers:{cookie}})).json() as any;assert.equal(dashboard.batches.length,0);assert.equal(dashboard.jobs.length,0);
  } finally {
    child.kill();await new Promise<void>(resolve=>{if(child.exitCode!==null)resolve();else child.once('exit',()=>resolve());});
    await rm(dir,{recursive:true,force:true});
  }
});
