import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { loadConfig } from './config.js';
import { Database } from './database.js';
import { Calls } from './calls.js';
import { Agents } from './agents.js';
import { evaluateCriticReport, type CriticEvalCaseResult, type CriticEvalReport, type ExpectedCriticCase } from './evals/metrics.js';

type Case = ExpectedCriticCase & { mutation:'none'|'lighting'|'background'|'color'|'shape'|'logo'|'text'; value?:string };
const dataPath=path.resolve('evals/critic-dataset-v2.json');
const gatesPath=path.resolve('evals/critic-release-gates.json');
function mug(color='#b51625',shape='normal',logo='GRAPES',text='ORIGINAL',background='#ffffff') {
  const body=shape==='tall'?'M165 115 H300 V350 Q300 395 255 395 H210 Q165 395 165 350Z':
    shape==='square'?'M145 155 H325 V335 Q325 380 280 380 H190 Q145 380 145 335Z':
    shape==='narrow'?'M180 150 H285 V335 Q285 380 250 380 H215 Q180 380 180 335Z':
    shape==='wide'?'M115 170 H340 V330 Q340 375 295 375 H160 Q115 375 115 330Z':'M145 155 H315 V330 Q315 375 270 375 H190 Q145 375 145 330Z';
  const logoText=logo.replace(/[&<>"']/g,'').slice(0,12), printed=text.replace(/[&<>"']/g,'').slice(0,12);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500"><rect width="500" height="500" fill="${background}"/><ellipse cx="245" cy="405" rx="150" ry="18" fill="#000" opacity=".1"/><path d="${body}" fill="${color}" stroke="#59131a" stroke-width="4"/><path d="M315 190 H355 Q420 265 355 320 H315" fill="none" stroke="${color}" stroke-width="27"/><text x="172" y="270" font-family="Arial" font-size="${logoText.length>7?22:30}" font-weight="bold" fill="white">${logoText}</text><text x="178" y="308" font-family="Arial" font-size="16" fill="white">${printed}</text></svg>`);
}
async function renderCase(test:Case){
  const originalSvg=mug();
  let candidate=mug();
  if(test.mutation==='color')candidate=mug(test.value!);
  if(test.mutation==='shape')candidate=mug('#b51625',test.value!);
  if(test.mutation==='logo')candidate=mug('#b51625','normal',test.value!);
  if(test.mutation==='text')candidate=mug('#b51625','normal','GRAPES',test.value!);
  if(test.mutation==='background')candidate=mug('#b51625','normal','GRAPES','ORIGINAL','#f2f2f2');
  if(test.mutation==='lighting')candidate=await sharp(mug()).modulate({brightness:0.93+((Number(test.id.split('-')[1])%5)*0.025)}).png().toBuffer();
  const original=await sharp(originalSvg).resize(384,384).png().toBuffer();
  candidate=await sharp(candidate).resize(384,384).png().toBuffer();
  return [original,candidate] as Buffer[];
}
function usageAllowed(){return process.env.FREE_TIER_CONFIRMED==='true';}
function safeError(error:unknown){
  let message=(error as Error)?.message||String(error);
  for(const secret of [config.GEMINI_API_KEY,config.OPENROUTER_API_KEY,config.DATABASE_URL])if(secret)message=message.replaceAll(secret,'[REDACTED]');
  return message.replace(/[A-Za-z0-9+/=]{120,}/g,'[long token omitted]').slice(0,500);
}
const config=loadConfig();
if(!usageAllowed())throw new Error('Live eval blocked: set FREE_TIER_CONFIRMED=true only after verifying provider allowances and approving this run.');
const data=JSON.parse(await readFile(dataPath,'utf8')) as {id:string;provenance:string;cases:Case[]};
const gates=JSON.parse(await readFile(gatesPath,'utf8'));
const preparedCases = await Promise.all(data.cases.map(async test => {
  const images = await renderCase(test);
  if (test.expected === 'fail' && images[0].equals(images[1])) {
    throw new Error(`Invalid evaluation case ${test.id}: identical images are labeled as a product change.`);
  }
  return { test, images };
}));
const db=await new Database().open(config);
try{
  const [user]=await db.query('SELECT tenant_id FROM users WHERE username=$1',[process.env.TEST_USER_A_USERNAME]);
  if(!user)throw new Error('Run npm run seed first so the evaluator can use a tenant-scoped call ledger.');
  const evalConfig={...config,GEMINI_FALLBACK_MODEL:'',PROVIDER_MAX_ATTEMPTS:1,PROVIDER_TIMEOUT_MS:60_000};
  const agents=new Agents(evalConfig,new Calls(db,evalConfig)), runId=randomUUID(), results:CriticEvalCaseResult[]=[];
  const modelChoice=process.env.CRITIC_EVAL_MODEL||`gemini:${config.GEMINI_MODEL}`;
  const delayMs=Math.max(0,Number(process.env.CRITIC_EVAL_DELAY_MS??5000));
  let consecutiveProviderFailures=0,providerCircuitReason:string|undefined;
  for(const { test, images } of preparedCases){
    if(providerCircuitReason){results.push({id:test.id,expected:test.expected,slice:test.slice,actual:'error',error:`Skipped after provider circuit breaker opened: ${providerCircuitReason}`});continue;}
    if(results.length&&delayMs)await new Promise(resolve=>setTimeout(resolve,delayMs));
    try{
      const critic=await agents.critic(user.tenant_id,`eval:${data.id}:${runId}:${test.id}`,{title:'Red ceramic mug'},images,modelChoice,{runId,graphNode:'critic_eval',agentName:'visual_critic'});
      results.push({id:test.id,expected:test.expected,slice:test.slice,actual:critic.verdict,confidence:critic.confidence,explanation:critic.explanation});
      consecutiveProviderFailures=0;
      process.stdout.write(`${test.id}: expected=${test.expected} actual=${critic.verdict}\n`);
    }catch(error){
      const message=safeError(error);results.push({id:test.id,expected:test.expected,slice:test.slice,actual:'error',error:message});process.stdout.write(`${test.id}: ERROR ${message}\n`);
      const providerFailure=/HTTP (?:429|5\d\d)|rate.?limit|quota exhausted|temporarily unavailable|timeout|aborted/i.test(message);
      if(providerFailure){
        consecutiveProviderFailures++;
        if(/timeout|aborted/i.test(message)||consecutiveProviderFailures>=2){providerCircuitReason=message;process.stdout.write(`Provider circuit breaker opened after ${consecutiveProviderFailures} consecutive provider errors. Remaining cases will be marked skipped.\n`);}
      }else consecutiveProviderFailures=0;
    }
  }
  const promptHash=results.length? (await db.query('SELECT prompt_hash FROM ai_calls WHERE tenant_id=$1 AND run_id=$2 AND operation=\'critic\' ORDER BY created_at DESC LIMIT 1',[user.tenant_id,runId]))[0]?.prompt_hash||'unknown':'unknown';
  const model=modelChoice.replace(/^(gemini:|openrouter:)/,'');
  const argv=process.argv;
  const baselineArg=argv.indexOf('--baseline');
  let baseline:CriticEvalReport|undefined;
  if(baselineArg>=0){const file=argv[baselineArg+1];if(!file)throw new Error('--baseline requires a report JSON path.');baseline=JSON.parse(await readFile(path.resolve(file),'utf8'));}
  const establishBaseline=argv.includes('--establish-baseline')||process.env.CRITIC_EVAL_MODE==='establish-baseline';
  const baselinePathFromEnv=process.env.CRITIC_EVAL_BASELINE;
  if(!baseline&&baselinePathFromEnv)baseline=JSON.parse(await readFile(path.resolve(baselinePathFromEnv),'utf8'));
  const report=evaluateCriticReport({runId,datasetId:data.id,model,promptHash,results,gates,provenance:data.provenance},baseline);
  if(!baseline&&!establishBaseline){report.releaseDecision='BLOCK';report.releaseReasons.push('No accepted baseline supplied; use --establish-baseline for the first gated baseline or --baseline <report.json> for a candidate release.');}
  const outDir=path.resolve('evals/reports');await mkdir(outDir,{recursive:true});
  const outPath=path.join(outDir,`${new Date().toISOString().replace(/[:.]/g,'-')}-${runId}.json`);
  await writeFile(outPath,JSON.stringify(report,null,2));
  if(establishBaseline&&report.releaseDecision==='PASS'){
    const baselineDir=path.resolve('evals/baselines');await mkdir(baselineDir,{recursive:true});
    await writeFile(path.join(baselineDir,'critic-baseline.json'),JSON.stringify(report,null,2));
    process.stdout.write('Accepted baseline updated: evals/baselines/critic-baseline.json\n');
  }
  process.stdout.write(`\nReport: ${outPath}\nRelease decision: ${report.releaseDecision}\n${JSON.stringify(report.metrics,null,2)}\n`);
  if(report.releaseDecision!=='PASS')process.exitCode=2;
}finally{await db.close();}
