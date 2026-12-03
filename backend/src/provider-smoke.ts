import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { loadConfig } from './config.js';
import { Database } from './database.js';
import { Calls } from './calls.js';
import { Agents } from './agents.js';
import { Media } from './media.js';
import { Budget } from './budget.js';

// Optional live smoke checks against configured providers; this is operational tooling, not server startup code.
const config=loadConfig(),db=await new Database().open(config);
const calls=new Calls(db,config),agents=new Agents(config,calls);
const media=new Media(config,db,calls,new Budget(db,config),agents);
const directory=path.resolve('../evidence');await mkdir(directory,{recursive:true});
const result: Record<string,unknown>={checkedAt:new Date().toISOString()};
try {
  // Check structured text generation, narration/transcription, and a controlled visual-drift critic fixture.
  const [user]=await db.query('SELECT tenant_id FROM users WHERE username=$1',[process.env.TEST_USER_A_USERNAME]);
  if(!user)throw new Error('Run npm run seed first.');
  const tenant=user.tenant_id;
  try {
    const plan=await agents.director(tenant,'provider-smoke-'+config.GEMINI_MODEL,{title:'Red ceramic mug',price:'20.00',currency:'USD',facts:{tags:['ceramic','red']}});
    result.gemini={ok:true,shots:plan.shots};console.log('Gemini structured Director output passed.');
  }catch(error){result.gemini={ok:false,error:(error as Error).message};console.log('Gemini smoke failed:',(error as Error).message);}
  try {
    const voice=await media.voice(tenant,'provider-smoke',{id:'provider-smoke-v1',plan:{voiceOver:'Discover your next everyday favourite. Explore the collection today.'}});
    result.voiceAndTranscription={ok:true,words:voice.words,audio:voice.audio};console.log('Piper synthesis and Groq word timings passed.');
  }catch(error){result.voiceAndTranscription={ok:false,error:(error as Error).message};console.log('Voice/transcription smoke failed:',(error as Error).message);}
  try {
    const image=async(color:string)=>sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500"><rect width="500" height="500" fill="white"/><path d="M140 150 H310 V330 Q310 375 265 375 H185 Q140 375 140 330Z" fill="${color}"/><path d="M310 185 H350 Q410 260 350 310 H310" fill="none" stroke="${color}" stroke-width="28"/><text x="168" y="270" font-size="32" fill="white">GRAPES</text></svg>`)).jpeg().toBuffer();
    const original=await image('#b51625'),changed=await image('#1751bd');
    await writeFile(path.join(directory,'critic-original.jpg'),original);await writeFile(path.join(directory,'critic-changed.jpg'),changed);
    const critic=await agents.critic(tenant,'provider-smoke-drift-'+config.GEMINI_MODEL,{title:'Red ceramic mug'},[original,changed]);
    result.critic={ok:critic.verdict!=='pass',syntheticFixture:true,...critic};console.log('Real vision critic result:',critic.verdict,critic.explanation);
  }catch(error){result.critic={ok:false,error:(error as Error).message};console.log('Critic smoke failed:',(error as Error).message);}
  await writeFile(path.join(directory,'provider-smoke.json'),JSON.stringify(result,null,2));
  if(Object.values(result).some(v=>typeof v==='object'&&v!==null&&'ok' in v&&v.ok===false))process.exitCode=1;
} finally {await db.close();}
