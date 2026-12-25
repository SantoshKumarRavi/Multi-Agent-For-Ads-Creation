import test from 'node:test';
import assert from 'node:assert/strict';
import { configSchema } from '../src/config.js';
import { modelLibrary } from '../src/models.js';
import { Agents } from '../src/agents.js';
import type { Calls, CallSpec } from '../src/calls.js';

const config = configSchema.parse({ GEMINI_API_KEY: 'fixture', OPENROUTER_ENABLED: 'true',
  OPENROUTER_API_KEY: 'fixture', FREE_TIER_CONFIRMED: 'true' });

test('manual catalog requires structured text output and image input for the critic', async context => {
  const entry = (id: string, image: boolean, structured = true) => ({ id, name: id,
    architecture: { input_modalities: image ? ['text', 'image'] : ['text'], output_modalities: ['text'] },
    supported_parameters: structured ? ['structured_outputs'] : [], pricing: { prompt: '0', completion: '0' },
  });
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => Response.json({ data: [
    entry('openai/vision', true), entry('other/text', false), entry('other/raw', true, false), entry('openrouter/auto', true),
  ] }));
  const library = modelLibrary(config);
  const { models } = await library.list();
  assert.deepEqual(models.slice(1).map(model => model.id), ['openrouter:openai/vision', 'openrouter:other/text']);
  await assert.rejects(library.validate({ critic: 'openrouter:other/text' }), /compatible model for critic/);
  const selection = await library.validate({ critic: 'openrouter:openai/vision', planner: 'openrouter:other/text' });
  assert.equal(selection.critic, 'openrouter:openai/vision');
  assert.equal(selection.director, `gemini:${config.GEMINI_MODEL}`);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('the critic sends the selected model and image payload through the provider ledger', async context => {
  const verdict = { verdict: 'pass', confidence: 0.95, shape: 'match', colour: 'match', logo: 'match', text: 'match', explanation: 'Matches the source.' };
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, 'openai/vision');
    assert.equal(body.response_format.type, 'json_schema');
    assert.match(body.messages[1].content[1].image_url.url, /^data:image\/png;base64,/);
    return Response.json({ choices: [{ message: { content: JSON.stringify(verdict) } }] });
  });
  const calls = { async run<T>(spec: CallSpec, perform: () => Promise<{ value: T }>) {
    assert.equal(spec.provider, 'openrouter');
    assert.equal(spec.model, 'openai/vision');
    return (await perform()).value;
  } } as unknown as Calls;
  const result = await new Agents(config, calls).critic('tenant', 'shot:critic', {}, [Buffer.from([137,80,78,71,13,10,26,10])], 'openrouter:openai/vision');
  assert.deepEqual(result, verdict);
});

test('the Product Claims Reviewer chooses allow-listed read tools and must inspect both before finishing',async context=>{
  const review={verdict:'revise',findings:[1,2,3].map(ordinal=>({ordinal,status:ordinal===2?'unsupported':'supported',issue:ordinal===2?'Unsupported material claim':''})),summary:'One unsupported claim'};
  const actions=[
    {action:'tool',toolName:'get_product_facts',ordinal:null,review:null,reason:'Retrieve source evidence.'},
    {action:'tool',toolName:'get_shot_plans',ordinal:null,review:null,reason:'Compare every proposed shot.'},
    {action:'final',toolName:null,ordinal:null,review,reason:'Both required sources were reviewed.'},
  ];
  let factsRead=0,shotsRead=0;
  const fetchedInputs:any[]=[];
  context.mock.method(globalThis,'fetch',async(_url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body));
    fetchedInputs.push(JSON.parse(body.messages[1].content[0].text));
    return Response.json({choices:[{message:{content:JSON.stringify(actions[fetchedInputs.length-1])}}]});
  });
  const callKeys:string[]=[];
  const calls={async run<T>(spec:CallSpec,perform:()=>Promise<{value:T}>){callKeys.push(spec.key);return (await perform()).value;}} as unknown as Calls;
  const outcome=await new Agents(config,calls).reviewClaims('tenant','reel',{
    getProductFacts:async()=>{factsRead++;return {facts:['ceramic']};},
    getShotPlans:async()=>{shotsRead++;return [{ordinal:1,plan:{visual:'Show mug'}}];},
  },'openrouter:openai/vision',{runId:'run',jobId:'job',reelId:'reel'},0);
  assert.equal(factsRead,1);assert.equal(shotsRead,1);assert.deepEqual(outcome.review,review);
  assert.deepEqual(outcome.toolCalls.map(call=>call.name),['get_product_facts','get_shot_plans']);
  assert.ok(outcome.toolCalls.every(call=>call.status==='succeeded'&&call.resultHash));
  assert.equal(new Set(callKeys).size,3);
  assert.equal(fetchedInputs[0].tool_results.get_product_facts,undefined);
  assert.deepEqual(fetchedInputs[1].tool_results.get_product_facts,{facts:['ceramic']});
  assert.deepEqual(fetchedInputs[2].tool_results.get_shot_plans,[{ordinal:1,plan:{visual:'Show mug'}}]);
});

test('the Product Claims Reviewer cannot finish before it calls both required tools',async context=>{
  const review={verdict:'pass',findings:[1,2,3].map(ordinal=>({ordinal,status:'supported',issue:''})),summary:'All claims supported'};
  context.mock.method(globalThis,'fetch',async()=>Response.json({choices:[{message:{content:JSON.stringify({action:'final',toolName:null,ordinal:null,review,reason:'Premature'})}}]}));
  const calls={async run<T>(_spec:CallSpec,perform:()=>Promise<{value:T}>){return (await perform()).value;}} as unknown as Calls;
  await assert.rejects(()=>new Agents(config,calls).reviewClaims('tenant','reel',{getProductFacts:async()=>({}),getShotPlans:async()=>[]},'openrouter:openai/vision'),/must inspect both/);
});
