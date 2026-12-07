import sharp from 'sharp';
import { z } from 'zod';
import { checked, DownloadPending, ProviderBusy, ProviderError } from './calls.js';
import type { Config } from './config.js';

const falModels = {
  kling: { endpoint: 'fal-ai/kling-video/v3/pro/image-to-video', label: 'Kling 3.0 Pro', seconds: 5 },
  veo: { endpoint: 'fal-ai/veo3.1/fast/image-to-video', label: 'Veo 3.1 Fast', seconds: 6 },
} as const;
export const videoModelSchema = z.enum(['huggingface', 'kling', 'veo', 'photo']);
export type VideoModel = z.infer<typeof videoModelSchema>;
export const falModel = (id: VideoModel) => id === 'kling' || id === 'veo' ? falModels[id] : undefined;

export function videoOptions(config: Config, hfReady: boolean) {
  return [
    { id: 'photo', label: 'Source photo motion', paid: false },
    ...(hfReady ? [{ id: 'huggingface', label: 'Hugging Face · ' + config.HF_SPACE_ID, paid: false }] : []),
    ...(config.FAL_ENABLED === 'true' && config.FAL_KEY ? Object.entries(falModels)
      .filter(([, model]) => model.seconds <= config.I2V_MAX_SECONDS)
      .map(([id, model]) => ({ id, label: model.label + ' · fal', paid: true })) : []),
  ];
}

export async function falVideo(config: Config, id: 'kling' | 'veo', source: string | Buffer, prompt: string,
  context: { requestId?: string; startedAt: number; saveRequestId: (id: string) => Promise<void> }) {
  const model = falModels[id];
  const host = 'https://queue.fal.run/';
  const headers = { Authorization: 'Key ' + config.FAL_KEY, 'Content-Type': 'application/json' };
  const call = (url: string, init: RequestInit = {}) => fetch(url, {
    ...init, headers, redirect: 'error', signal: AbortSignal.timeout(12000),
  });
  let requestId = context.requestId;
  if (!requestId) {
    const framed = await sharp(source).resize(720,1280,{ fit:'contain', background:'#f0f1eb' }).jpeg({ quality:92 }).toBuffer();
    const image = 'data:image/jpeg;base64,' + framed.toString('base64');
    const input = id === 'kling'
      ? { start_image_url: image, duration: String(model.seconds) }
      : { image_url: image, duration: `${model.seconds}s`, aspect_ratio: '9:16', resolution: '720p' };
    const response = await checked(await call(host + model.endpoint, { method: 'POST',
      body: JSON.stringify({ ...input, prompt, generate_audio: false }),
    }));
    requestId = z.object({ request_id: z.string().uuid() }).parse(await response.json()).request_id;
    await context.saveRequestId(requestId);
  }
  const url = host + model.endpoint.split('/').slice(0,2).join('/') + '/requests/' + encodeURIComponent(requestId);
  async function readResult(endpoint: string) {
    try { return await (await checked(await call(endpoint))).json(); }
    catch { throw new DownloadPending('The fal request ID is saved. Retry to resume checking the same generation.'); }
  }
  const status = await readResult(url + '/status');
  if (status.status === 'IN_QUEUE' || status.status === 'IN_PROGRESS') {
    if (Date.now() - context.startedAt >= 20 * 60_000) {
      throw new DownloadPending('The fal request is still queued or rendering after 20 minutes. Retry checks the saved request.');
    }
    throw new ProviderBusy('Waiting for the saved fal video request.');
  }
  if (status.status !== 'COMPLETED') throw new DownloadPending('fal returned an unknown request state. Retry checks the saved request.');
  if (status.error) throw new ProviderError('fal reported a failed generation.', 422);
  const result = z.object({ video: z.object({ url: z.string().url() }) }).safeParse(await readResult(url));
  if (!result.success) throw new DownloadPending('fal completed the request but did not return a usable video URL.');
  return { requestId, url: result.data.video.url };
}
