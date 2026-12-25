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
  const child=spawn(process.execPath,['--import','tsx','src/main.ts'],{cwd:process.cwd(),env:{...process.env,NODE_ENV:'test',DATABASE_URL:'',FREE_TIER_CONFIRMED:'true',LIVE_PROVIDER_CALLS_ENABLED:'true',PUBLIC_REGISTRATION_ENABLED:'true',MEDIA_DIR:path.join(dir,'media'),PORT:String(port),WORKER_ENABLED:'false',GEMINI_API_KEY:'fixture',GROQ_API_KEY:'fixture',TTS_PROVIDER:'elevenlabs',ELEVENLABS_API_KEY:'fixture',ELEVENLABS_VOICE_ID:'fixture',SUPABASE_URL:'',SUPABASE_SECRET_KEY:''},stdio:['ignore','pipe','pipe']});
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
    const library = await (await request('/models',a)).json() as { models: { id:string }[] };
    const native = library.models.find(model => model.id.startsWith('gemini:'))!;
    assert.ok(native);
    assert.equal((await request('/batches',a,{catalogId:imported.id,idempotencyKey:randomUUID(),
      models:{critic:'openrouter:unknown/model'},
    })).status,400);
    const invalid = await request('/catalog/csv',a,{csv:'title,price,image_url\nMug,,https://example.com/mug.jpg',name:'Invalid'});
    assert.equal(invalid.status,400);
    assert.match((await invalid.json() as { error:string }).error,/Product row 1: Price is required/);
    const other=await (await request('/dashboard',b)).json() as any; assert.equal(other.catalogs.length,0);
    const leaked=await (await request(`/catalog/${imported.id}/products`,b)).json() as any;assert.equal(leaked.length,0);
    assert.equal((await request(`/assets/${randomUUID()}`,b)).status,404);
    const key=randomUUID();const results=await Promise.all(Array.from({length:5},()=>request('/batches',a,{catalogId:imported.id,idempotencyKey:key}).then(r=>r.json() as Promise<any>)));
    assert.ok(results[0].id && results.every(x=>x.id===results[0].id));
    assert.deepEqual(results[0].model_selections,{planner:native.id,director:native.id,budget:native.id,critic:native.id});
    const dashboard=await (await request('/dashboard',a)).json() as any;
    assert.equal(dashboard.batches.length,1);assert.equal(dashboard.jobs.length,1);assert.equal(dashboard.logs.length,0);
    const repeat = await request('/batches',a,{catalogId:imported.id,idempotencyKey:randomUUID()});
    assert.equal(repeat.status,200);
    assert.notEqual((await repeat.json() as { id:string }).id,results[0].id);
    const afterRepeat = await (await request('/dashboard',a)).json() as any;
    assert.equal(afterRepeat.jobs.length,2);
    const small = await (await request('/catalog/csv',a,{
      csv:'title,price,image_url\nMug,0,https://example.com/mug.jpg',name:'Small catalog',
    })).json() as { id:string };
    assert.equal((await request('/batches',a,{catalogId:small.id,idempotencyKey:randomUUID()})).status,400);
    const productResponse = await request('/catalog/product',a,{
      catalogId:small.id,name:'Small catalog updated',title:'Travel mug',image_url:'https://example.com/travel-mug.jpg',price:99,currency:'INR',
    });
    assert.equal(productResponse.status,200);
    const updated = await productResponse.json() as { id:string };
    assert.notEqual(updated.id,small.id);
    const products = await (await request('/catalog/'+updated.id+'/products',a)).json() as { id:string }[];
    assert.equal(products.length,2);
    const single = await request('/batches',a,{catalogId:updated.id,productIds:[products[0].id],videoModel:'photo',idempotencyKey:randomUUID()});
    assert.equal(single.status,200);
    assert.deepEqual((await single.json() as {product_ids:string[]}).product_ids,[products[0].id]);
    assert.equal((await request('/batches',a,{catalogId:small.id,productIds:[products[0].id],idempotencyKey:randomUUID()})).status,400);
    const wideCsv='id,title,price,image_url,currency\n'+Array.from({length:10},(_,i)=>`wide-${i},Wide product ${i},10,https://example.com/wide-${i}.jpg,USD`).join('\n');
    const wideCatalog=await (await request('/catalog/csv',a,{csv:wideCsv,name:'Ten product catalog'})).json() as {id:string};
    const wideProducts=await (await request('/catalog/'+wideCatalog.id+'/products',a)).json() as {id:string}[];
    assert.equal(wideProducts.length,10);
    const wideBatch=await request('/batches',a,{catalogId:wideCatalog.id,productIds:wideProducts.slice(0,3).map(product=>product.id),template:{brandName:'Demo',logoUrl:'',brandColor:'#657c52',benefitLine:'Shop the collection'},idempotencyKey:randomUUID()});
    assert.equal(wideBatch.status,200);
    assert.equal((await wideBatch.json() as {product_ids:string[]}).product_ids.length,3);
    assert.equal((await request('/batches',a,{catalogId:wideCatalog.id,productIds:wideProducts.slice(0,4).map(product=>product.id),template:{brandName:'Demo',logoUrl:'',brandColor:'#657c52',benefitLine:'Shop the collection'},idempotencyKey:randomUUID()})).status,400);
    const graph = await (await request('/workflow',a)).json() as { reel:{ nodes:string[] } };
    assert.ok(graph.reel.nodes.includes('make_and_critic'));
  } finally {
    child.kill();await new Promise<void>(resolve=>{if(child.exitCode!==null)resolve();else child.once('exit',()=>resolve());});
    await rm(dir,{recursive:true,force:true});
  }
});

test('a paused cloud configuration rejects batch creation before queuing work',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'grapes-paused-api-'));
  const port=21000+Math.floor(Math.random()*10000);
  const child=spawn(process.execPath,['--import','tsx','src/main.ts'],{cwd:process.cwd(),env:{...process.env,NODE_ENV:'test',DATABASE_URL:'',FREE_TIER_CONFIRMED:'false',PUBLIC_REGISTRATION_ENABLED:'true',MEDIA_DIR:path.join(dir,'media'),PORT:String(port),WORKER_ENABLED:'false'},stdio:['ignore','pipe','pipe']});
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
    const sample=await fetch(root+'/catalog/mock',{method:'POST',headers:{cookie,'content-type':'application/json'},body:'{}'});
    assert.equal(sample.status,200);const sampleCatalog=await sample.json() as any;
    const sampleProducts=await(await fetch(root+`/catalog/${sampleCatalog.id}/products`,{headers:{cookie}})).json() as any[];
    assert.equal(sampleProducts.length,3);assert.ok(sampleProducts.every(product=>product.image_url.includes('/demo-products/')));
    const template={brandName:'Demo',logoUrl:'',brandColor:'#657c52',benefitLine:'Shop the collection'};
    const templateBatch=await fetch(root+'/batches',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({catalogId:sampleCatalog.id,productIds:sampleProducts.map(product=>product.id),template,idempotencyKey:randomUUID()})});
    assert.equal(templateBatch.status,200,'deterministic catalog template batches are available while cloud providers are paused');
    const dashboard=await(await fetch(root+'/dashboard',{headers:{cookie}})).json() as any;assert.equal(dashboard.batches.length,1);assert.equal(dashboard.jobs.length,1);
  } finally {
    child.kill();await new Promise<void>(resolve=>{if(child.exitCode!==null)resolve();else child.once('exit',()=>resolve());});
    await rm(dir,{recursive:true,force:true});
  }
});
