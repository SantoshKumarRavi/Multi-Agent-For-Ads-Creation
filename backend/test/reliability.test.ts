import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { loadConfig } from '../src/config.js';
import { Database } from '../src/database.js';
import { Auth } from '../src/auth.js';
import { Budget } from '../src/budget.js';
import { Calls, ProviderError, AmbiguousCall } from '../src/calls.js';
import { Catalog } from '../src/catalog.js';
import { Media } from '../src/media.js';
import { Workflow } from '../src/workflow.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

async function fixture(options: Record<string,unknown> = {}) {
  const config=loadConfig({NODE_ENV:'test',DATABASE_URL:'',FREE_TIER_CONFIRMED:'true',VIDEO_PROVIDER_CONCURRENCY:'5',PROVIDER_VIDEO_SECONDS:'10',PROVIDER_VIDEO_CREDITS:'2',TENANT_VIDEO_SECONDS:'10',TENANT_VIDEO_CREDITS:'2',...options});
  const db=await new Database().open(config); const auth=new Auth(db,config);
  async function user(name:string) { const session=await auth.register(name,'test-password-123',name); return auth.resolve(session.token); }
  return {config,db,auth,user};
}
test('accounts derive brand from the session and catalog data is isolated',async()=>{
  const f=await fixture(); try {
    const a=await f.user('brand_a'),b=await f.user('brand_b');
    assert.notEqual(a.tenant_id,b.tenant_id);
    const catalog=new Catalog(f.db);
    const created=await catalog.csv(a.tenant_id,'id,title,price,image_url,currency\n1,Sample,19.00,https://example.com/a.jpg,USD','A');
    assert.equal((await f.db.query('SELECT * FROM products WHERE catalog_id=$1 AND tenant_id=$2',[created.id,b.tenant_id])).length,0);
    assert.equal((await f.db.query('SELECT * FROM products WHERE catalog_id=$1 AND tenant_id=$2',[created.id,a.tenant_id])).length,1);
    await assert.rejects(()=>f.auth.resolve('made-up-token'));
  } finally {await f.db.close();}
});
test('five concurrent reservations cannot exceed shared tenant and provider budgets',async()=>{
  const f=await fixture(); try {
    const a=await f.user('budget_brand'),budget=new Budget(f.db,f.config);
    const results=await Promise.all(Array.from({length:5},(_,i)=>budget.reserve(a.tenant_id,'reservation-'+i,5,1)));
    assert.equal(results.filter(Boolean).length,2);
    const events=await f.db.query('SELECT outcome,reason,details FROM budget_events WHERE tenant_id=$1 ORDER BY outcome',[a.tenant_id]);
    assert.equal(events.filter(e=>e.outcome==='approved').length,2);
    assert.equal(events.filter(e=>e.outcome==='denied').length,3);
    assert.ok(events.filter(e=>e.outcome==='denied').every(e=>e.reason==='Insufficient available application budget'));
    const rows=await budget.snapshot(a.tenant_id);
    assert.ok(rows.every(r=>r.remaining_seconds===0 && r.remaining_credits===0));
    assert.equal(await budget.reserve(a.tenant_id,'reservation-0',5,1),true);
    assert.equal((await f.db.query('SELECT * FROM reservations')).length,2);
    await budget.settle('reservation-0'); await budget.settle('reservation-0');
    assert.equal((await f.db.query("SELECT id FROM budget_events WHERE tenant_id=$1 AND outcome='consumed'",[a.tenant_id])).length,1);
    const [r]=await f.db.query("SELECT * FROM budgets WHERE id='provider:huggingface'");
    assert.equal(Number(r.seconds_used),5); assert.equal(Number(r.seconds_reserved),5);
  } finally {await f.db.close();}
});
test('budget limit changes preserve usage and active reservations',async()=>{
  const f=await fixture(); try {
    const a=await f.user('limit_brand'),budget=new Budget(f.db,f.config);
    assert.equal(await budget.reserve(a.tenant_id,'limit-reservation',3.5,1),true);
    await assert.rejects(()=>budget.updateLimits(a.tenant_id,'shared',3,1),/lower than usage/);
    await budget.updateLimits(a.tenant_id,'shared',20,5);
    await budget.updateLimits(a.tenant_id,'brand',20,5);
    const rows=await budget.snapshot(a.tenant_id);
    assert.ok(rows.every(r=>r.remaining_seconds===16.5 && r.remaining_credits===4));
    await budget.settle('limit-reservation');
    assert.ok((await budget.snapshot(a.tenant_id)).every(r=>r.remaining_seconds===16.5));
  } finally {await f.db.close();}
});
test('429 retries are capped and successful calls are reused',async()=>{
  const f=await fixture(); try {
    const user=await f.user('retry_brand'), waits:number[]=[]; const calls=new Calls(f.db,f.config,async ms=>{waits.push(ms)}); let n=0;
    const spec={tenant:user.tenant_id,key:'test',provider:'fake',model:'fake',operation:'render'};
    const out=await calls.run(spec,async()=>{n++;if(n<3)throw new ProviderError('rate limited',429,2000);return {value:{ok:true}};});
    assert.equal(out.ok,true);assert.equal(n,3);assert.ok(waits.every(ms=>ms>=2000));
    const repeated=await calls.run(spec,async()=>{throw new Error('must not rerun');}); assert.equal(repeated.ok,true);
    let failed=0; await assert.rejects(()=>calls.run({...spec,key:'always-429'},async()=>{failed++;throw new ProviderError('rate limited',429);}),/rate limited/); assert.equal(failed,3);
    let submits=0; await assert.rejects(()=>calls.run({...spec,key:'timeout'},async()=>{submits++;throw new Error('socket timeout');}),AmbiguousCall);
    await assert.rejects(()=>calls.run({...spec,key:'timeout'},async()=>{submits++;return {value:{ok:true}};}),AmbiguousCall); assert.equal(submits,1);
  } finally {await f.db.close();}
});
test('LangGraph replay retains completed product selection and shot assets',async()=>{
  const f=await fixture(); try {
    const user=await f.user('graph_brand'), cat=new Catalog(f.db);
    const csv='id,title,price,image_url,currency\n'+Array.from({length:5},(_,i)=>`${i},Product ${i},10,https://example.com/${i}.jpg,USD`).join('\n');
    const catalog=await cat.csv(user.tenant_id,csv,'test'); const batch=randomUUID();
    await f.db.query('INSERT INTO batches(id,tenant_id,catalog_id,idempotency_key) VALUES($1,$2,$3,$4)',[batch,user.tenant_id,catalog.id,'key']);
    let selections=0,directions=0,makes=0,interrupted=true;
    const fakeAgents:any={planner:async(_t:string,_b:string,ps:any[])=>{selections++;return {selected:ps.map(p=>({productId:p.id,score:80,reason:'Photo and listed price'}))};},director:async()=>{directions++;return {shots:['hook','hero','cta'].map((type,i)=>({type,durationSeconds:[3,5,4][i],visual:'Show product',onScreenText:'Explore',voiceOver:'Explore'}))};},budget:async()=>({decisions:[1,2,3].map(ordinal=>({ordinal,mode:'cheap_motion',reason:'Use still'}))}),revise:async(_t:string,_id:string,plan:any)=>({...plan,onScreenText:'Revised'})};
    const fakeMedia:any={source:async()=>'/source',materialize:async(v:string)=>v,cheap:async()=>{makes++},composeShot:async(_t:string,_r:string,s:any)=>{if(s.ordinal===2 && interrupted){interrupted=false;throw new Error('simulated process interruption');}return '/'+s.id;},asset:async(t:string,r:string,s:string|null,kind:string,file:string)=>{const id=randomUUID();await f.db.query('INSERT INTO assets(id,tenant_id,reel_id,shot_id,kind,path,checksum,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,t,r,s,kind,file,'sha','{}']);return id},assemble:async()=>'/reel'};
    const graph=new Workflow(f.db,f.config,fakeAgents,new Budget(f.db,f.config),fakeMedia);
    await graph.batch(user.tenant_id,batch);await graph.batch(user.tenant_id,batch);assert.equal(selections,1);
    const reels=await f.db.query('SELECT * FROM reels WHERE batch_id=$1',[batch]);assert.equal(reels.length,5);
    const reel=reels[0].id;
    await assert.rejects(()=>graph.reel(user.tenant_id,batch,reel),/simulated process interruption/);
    const [saved]=await f.db.query('SELECT asset_id FROM shots WHERE reel_id=$1 AND ordinal=1',[reel]);
    assert.ok(saved.asset_id);
    await graph.reel(user.tenant_id,batch,reel);
    const before=await f.db.query('SELECT ordinal,asset_id FROM shots WHERE reel_id=$1 ORDER BY ordinal',[reel]);
    await graph.reel(user.tenant_id,batch,reel);
    const after=await f.db.query('SELECT ordinal,asset_id FROM shots WHERE reel_id=$1 ORDER BY ordinal',[reel]);
    assert.equal(directions,1);assert.equal(makes,4);assert.deepEqual(after,before);assert.equal(after[0].asset_id,saved.asset_id);
    const [original]=await f.db.query('SELECT * FROM shots WHERE reel_id=$1 AND ordinal=2',[reel]);
    await f.db.query('INSERT INTO shots(id,tenant_id,reel_id,ordinal,version,plan,decision,comment) VALUES($1,$2,$3,2,2,$4,$5,$6)',[randomUUID(),user.tenant_id,reel,JSON.stringify(original.plan),JSON.stringify(original.decision),'Change the text']);
    await graph.reel(user.tenant_id,batch,reel);
    const current=await f.db.query('SELECT DISTINCT ON (ordinal) ordinal,asset_id,plan FROM shots WHERE reel_id=$1 ORDER BY ordinal,version DESC',[reel]);
    assert.equal(current[0].asset_id,before[0].asset_id);assert.notEqual(current[1].asset_id,before[1].asset_id);assert.equal(current[2].asset_id,before[2].asset_id);assert.equal(current[1].plan.onScreenText,'Revised');
  } finally {await f.db.close();}
});
test('FFmpeg creates vertical still motion using the real source photo',async()=>{
  const folder=await mkdtemp(path.join(os.tmpdir(),'grapes-media-')); const f=await fixture({MEDIA_DIR:folder,RENDER_WIDTH:'180',RENDER_HEIGHT:'320'});
  try { const source=path.join(folder,'source.jpg'),out=path.join(folder,'motion.mp4');await sharp({create:{width:400,height:400,channels:3,background:'#c5dfe9'}}).jpeg().toFile(source);
    const media=new Media(f.config,f.db,new Calls(f.db,f.config),new Budget(f.db,f.config),{} as any);
    await media.cheap(source,out,1);assert.ok((await readFile(out)).length>500);
  } finally {await f.db.close();await rm(folder,{recursive:true,force:true});}
});
test('FFmpeg composes word-timed captions, narration and a music bed',async()=>{
  const folder=await mkdtemp(path.join(os.tmpdir(),'grapes-compose-')); const f=await fixture({MEDIA_DIR:folder,RENDER_WIDTH:'180',RENDER_HEIGHT:'320'});
  try {
    const source=path.join(folder,'source.jpg'),visual=path.join(folder,'visual.mp4'),audio=path.join(folder,'voice.wav');
    await sharp({create:{width:400,height:400,channels:3,background:'#c5dfe9'}}).jpeg().toFile(source);
    const media=new Media(f.config,f.db,new Calls(f.db,f.config),new Budget(f.db,f.config),{} as any);
    await media.cheap(source,visual,2);
    await promisify(execFile)(f.config.FFMPEG_PATH,['-y','-f','lavfi','-i','sine=frequency=500:duration=1','-ar','44100',audio]);
    media.voice=async()=>({audio,words:[{word:'Hello',start:0,end:.5},{word:'there',start:.5,end:1}]});
    const result=await media.composeShot('tenant','reel',{id:'shot',plan:{durationSeconds:2,onScreenText:'Product',voiceOver:'Hello there'}} ,visual);
    assert.ok((await readFile(result)).length>500);
    const reel=await media.assemble('tenant','reel',[result,result,result]);
    assert.ok((await readFile(reel)).length>500);
  } finally {await f.db.close();await rm(folder,{recursive:true,force:true});}
});
test('media asset keys resolve under a relocated media directory',async()=>{
  const dbdir=await mkdtemp(path.join(os.tmpdir(),'grapes-relocate-'));
  const oldDir=path.join(dbdir,'old-media'),newDir=path.join(dbdir,'new-media');
  const f=await fixture({MEDIA_DIR:oldDir});
  try {
    const user=await f.user('move_brand'),catalog=new Catalog(f.db);
    const imported=await catalog.csv(user.tenant_id,'id,title,price,image_url,currency\n1,Product,2,https://example.com/a.jpg,USD','one');
    const batch=randomUUID(),reel=randomUUID();
    await f.db.query('INSERT INTO batches(id,tenant_id,catalog_id,idempotency_key) VALUES($1,$2,$3,$4)',[batch,user.tenant_id,imported.id,'move']);
    const product=(await f.db.query('SELECT id FROM products WHERE catalog_id=$1',[imported.id]))[0];
    await f.db.query('INSERT INTO reels(id,tenant_id,batch_id,product_id,rank,selection) VALUES($1,$2,$3,$4,1,$5)',[reel,user.tenant_id,batch,product.id,'{}']);
    const file=path.join(oldDir,user.tenant_id,reel,'asset.mp4');
    const fs=await import('node:fs/promises');await fs.mkdir(path.dirname(file),{recursive:true});await writeFile(file,'clip');
    const media=new Media(f.config,f.db,new Calls(f.db,f.config),new Budget(f.db,f.config),{} as any);
    const asset=await media.asset(user.tenant_id,reel,null,'reel',file);
    const [row]=await f.db.query('SELECT path FROM assets WHERE id=$1',[asset]);
    assert.equal(row.path,path.relative(oldDir,file).split(path.sep).join('/'));
    const config=loadConfig({NODE_ENV:'test',MEDIA_DIR:newDir});
    const relocated=new Media(config,f.db,new Calls(f.db,config),new Budget(f.db,config),{} as any);
    assert.equal(relocated.resolveAssetPath(row.path),path.join(newDir,user.tenant_id,reel,'asset.mp4'));
    assert.throws(()=>relocated.resolveAssetPath('../outside'),/Invalid stored media path/);
  } finally {await f.db.close();await rm(dbdir,{recursive:true,force:true});}
});
