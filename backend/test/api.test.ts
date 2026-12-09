import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';

// Integration test launches the real Nest server against its isolated test database and exercises cookie-scoped routes.
test('HTTP sessions isolate catalogs and repeated batch requests create one job',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'grapes-api-'));
  const port=21000+Math.floor(Math.random()*20000);
  const child=spawn(process.execPath,['--import','tsx','src/main.ts'],{cwd:process.cwd(),env:{...process.env,NODE_ENV:'test',DATABASE_URL:'',FREE_TIER_CONFIRMED:'true',MEDIA_DIR:path.join(dir,'media'),PORT:String(port),WORKER_ENABLED:'false',GEMINI_API_KEY:'fixture',GROQ_API_KEY:'fixture',TTS_PROVIDER:'elevenlabs',ELEVENLABS_API_KEY:'fixture',ELEVENLABS_VOICE_ID:'fixture',SUPABASE_URL:'',SUPABASE_SECRET_KEY:''},stdio:['ignore','pipe','pipe']});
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

test('Shopify and WooCommerce imports persist private catalogs and queue a selected product', async () => {
  const listener = createServer();
  const port = await new Promise<number>((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const address = listener.address();
      listener.close(error => {
        if (error) reject(error);
        else if (!address || typeof address === 'string') reject(new Error('Unable to allocate a TCP port'));
        else resolve(address.port);
      });
    });
  });
  const child = spawn(process.execPath, ['--import','tsx','--import','./test/fixture-store-fetch.mjs','src/main.ts'], {
    cwd: process.cwd(), stdio: ['ignore','pipe','pipe'],
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test', DATABASE_URL: '',
      OTEL_EXPORTER_OTLP_ENDPOINT: '', WORKER_ENABLED: 'false', PUBLIC_REGISTRATION_ENABLED: 'true',
      FREE_TIER_CONFIRMED: 'true', GEMINI_API_KEY: 'fixture', GROQ_API_KEY: 'fixture',
      TTS_PROVIDER: 'elevenlabs', ELEVENLABS_API_KEY: 'fixture', ELEVENLABS_VOICE_ID: 'fixture',
      SUPABASE_URL: '', SUPABASE_SECRET_KEY: '', WOOCOMMERCE_ALLOWED_STORES: 'https://fixture-woo.example.com/store/' },
  });
  let output = '';
  child.stdout.on('data', chunk => output += chunk);
  child.stderr.on('data', chunk => output += chunk);
  const root = `http://127.0.0.1:${port}/api`;
  const request = (route: string, cookie = '', body?: unknown) => fetch(root + route, {
    method: body === undefined ? 'GET' : 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 100 && !ready; attempt++) {
      try { ready = (await request('/health')).ok; } catch {}
      if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready, output);
    const register = async (username: string) => {
      const response = await request('/register', '', { username, password: 'password-test-123' });
      assert.equal(response.status, 200);
      return response.headers.get('set-cookie')!.split(';')[0];
    };
    const owner = await register('store_catalog_owner');
    const other = await register('store_catalog_other');
    const shopify = { platform: 'shopify', name: 'Shopify import', store: 'fixture.myshopify.com', token: 'fixture-admin-token' };
    const woo = { platform: 'woocommerce', name: 'Woo import', store: 'https://fixture-woo.example.com/store' };
    assert.equal((await request('/catalog/store', '', shopify)).status, 401);
    assert.equal((await request('/catalog/store', owner, { ...shopify, store: 'example.com' })).status, 400);
    assert.equal((await request('/catalog/store', owner, { ...shopify, token: 'wrong-fixture-token' })).status, 422);
    assert.equal((await request('/catalog/store', owner, { ...woo, store: 'https://other.example.com' })).status, 403);
    for (const [input, count, currency, amount] of [[shopify, 2, 'CAD', 13.45], [woo, 26, 'GBP', 34.56]] as const) {
      const response = await request('/catalog/store', owner, input);
      assert.equal(response.status, 200);
      const catalog = await response.json() as { id: string; source: string };
      assert.ok(catalog.source.startsWith(input.platform + ':'));
      assert.ok(!JSON.stringify(catalog).includes('fixture-admin-token'));
      const productsPath = `/catalog/${catalog.id}/products`;
      const products = await (await request(productsPath, owner)).json() as { id:string; currency:string; price:string }[];
      assert.equal(products.length, count);
      assert.ok(products.every(product => product.currency === currency && Number(product.price) === amount));
      assert.deepEqual(await (await request(productsPath, other)).json(), []);
      const repeated = await (await request('/catalog/store', owner, input)).json() as { id:string };
      assert.equal(repeated.id, catalog.id);
      const batch = await request('/batches', owner, {
        catalogId: catalog.id, productIds: [products[0].id], videoModel: 'photo', idempotencyKey: randomUUID(),
      });
      assert.equal(batch.status, 200);
      assert.deepEqual((await batch.json() as { product_ids:string[] }).product_ids, [products[0].id]);
    }
    const dashboard = await (await request('/dashboard', owner)).json() as { jobs: { status: string }[] };
    assert.equal(dashboard.jobs.length, 2);
    assert.ok(dashboard.jobs.every(job => job.status === 'queued'));
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
      child.kill();
      await exited;
    }
  }
});
