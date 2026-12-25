import test from 'node:test';
import assert from 'node:assert/strict';
import { configSchema } from '../src/config.js';
import { ProviderBusy } from '../src/calls.js';
import { falVideo, videoOptions } from '../src/video-models.js';
import { quotaIsExhausted } from '../src/quotas.js';
import sharp from 'sharp';

test('provider quota exhaustion is separate from unknown or stale values', () => {
  assert.equal(quotaIsExhausted({ remaining: 0 }),true);
  assert.equal(quotaIsExhausted({ remaining: 20, runsRemaining: '0' }),true);
  assert.equal(quotaIsExhausted({ remaining: 0, refreshError:'offline' }),false);
  assert.equal(quotaIsExhausted({ remaining: 0, stale:true }),false);
  assert.equal(quotaIsExhausted({ remaining:null }),false);
});

test('fal uses separate model inputs and resumes a saved Kling request without submitting again', async context => {
  const config = configSchema.parse({ FAL_ENABLED:'true', FAL_KEY:'fixture', I2V_MAX_SECONDS:6 });
  assert.deepEqual(videoOptions(config,false).map(option => option.id),['photo','kling','veo']);
  const source = await sharp({ create:{ width:60,height:60,channels:3,background:'#833' } }).jpeg().toBuffer();
  const requestId = '8128c94a-563b-454b-a368-637e190669c8';
  const videoUrl = 'https://v3.fal.media/files/fixture.mp4';
  let submissions = 0;
  let ready = false;
  context.mock.method(globalThis,'fetch',async (url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      submissions++;
      const data = JSON.parse(String(init.body));
      assert.equal(data.generate_audio,false);
      assert.match(data.start_image_url,/^data:image\/jpeg;base64,/);
      return Response.json({ request_id:requestId });
    }
    if (url.endsWith('/status')) return Response.json({ status:ready ? 'COMPLETED' : 'IN_QUEUE' });
    return Response.json({ video:{ url:videoUrl } });
  });
  let saved: string | undefined;
  const saveRequestId = async (value: string) => { saved = value; };
  const startedAt = Date.now();
  await assert.rejects(falVideo(config,'kling',source,'Prompt',{ startedAt, saveRequestId }),ProviderBusy);
  assert.equal(saved,requestId);
  ready = true;
  const result = await falVideo(config,'kling',source,'Prompt',{ requestId:saved, startedAt, saveRequestId });
  assert.equal(result.url,videoUrl);
  assert.equal(submissions,1);
});
