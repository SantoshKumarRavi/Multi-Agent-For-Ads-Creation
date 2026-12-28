import type { Product } from './catalog';
import type { TemplateConfig } from './templates';
import { drawFrame, frameSizeFor, type TemplateAssets } from './renderer';
import { renderMusicBed, scheduleMusicBed } from './audio';
import { PRESET_BY_ID } from './templates';
import type { ArrayBufferTarget as MuxerTarget, Muxer as Mp4Muxer } from 'mp4-muxer';

export type RecordResult = {
  blob: Blob; mime: string; extension: 'mp4' | 'webm'; duration: number;
  width: number; height: number; hasAudio: boolean; poster: string; bytes: number;
};

export type RecordOptions = {
  onProgress?: (elapsed: number, duration: number) => void;
  signal?: AbortSignal;
  fps?: number;
};

const MP4_AUDIO = 'video/mp4;codecs=avc1.42E01E,mp4a.40.2';
const WEBM_AUDIO = 'video/webm;codecs=vp9,opus';
const AVC_CODECS = ['avc1.640028', 'avc1.4D4028', 'avc1.42E028', 'avc1.420028'];
const AAC_CODEC = 'mp4a.40.2';
const AUDIO_SAMPLE_RATE = 48_000;
const AUDIO_CHANNELS = 2;
const VIDEO_BITRATE = 9_000_000;
const AUDIO_BITRATE = 128_000;

function webCodecsAvailable(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined'
    && typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined'
    && typeof OfflineAudioContext !== 'undefined' && typeof MessageChannel !== 'undefined'
    && (typeof isSecureContext === 'undefined' || isSecureContext);
}

export function isMp4RecordingSupported(): boolean {
  if (webCodecsAvailable()) return true;
  if (typeof MediaRecorder === 'undefined') return false;
  try { return MediaRecorder.isTypeSupported(MP4_AUDIO) || MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.42E01E'); } catch { return false; }
}

export function pickMimeType(withAudio: boolean): string {
  const candidates = withAudio
    ? [MP4_AUDIO, 'video/mp4;codecs=avc1.4D401F,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E', 'video/mp4',
      WEBM_AUDIO, 'video/webm;codecs=vp8,opus', 'video/webm']
    : ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  for (const candidate of candidates) {
    try { if (MediaRecorder.isTypeSupported(candidate)) return candidate; } catch { /* try next */ }
  }
  return '';
}

export function renderPoster(product: Product, config: TemplateConfig, assets: TemplateAssets, options: { ratio?: number; width?: number; quality?: number } = {}): string {
  const width = options.width ?? 432;
  const size = frameSizeFor(config);
  const height = Math.round((width * size.height) / size.width);
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d'); if (!ctx) return '';
  const ratio = options.ratio ?? 0.64;
  drawFrame(ctx, { width, height }, product, config, assets, config.duration * ratio, config.duration);
  try { return canvas.toDataURL('image/jpeg', options.quality ?? 0.82); } catch { return ''; }
}

function abortError(): Error {
  try { return new DOMException('Render cancelled', 'AbortError'); } catch { return new Error('Render cancelled'); }
}

function isAbort(error: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || (error instanceof DOMException && error.name === 'AbortError')
    || (error instanceof Error && error.name === 'AbortError');
}

function yieldToUi(): Promise<void> {
  return new Promise(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
    channel.port2.postMessage(0);
  });
}

function waitForDequeue(encoder: EventTarget & { encodeQueueSize: number }): Promise<void> {
  return new Promise(resolve => {
    const done = () => { encoder.removeEventListener('dequeue', done); resolve(); };
    encoder.addEventListener('dequeue', done);
  });
}

async function pickAvcCodec(width: number, height: number, fps: number): Promise<string | null> {
  for (const codec of AVC_CODECS) {
    try {
      const support = await VideoEncoder.isConfigSupported({ codec, width, height, bitrate: VIDEO_BITRATE, framerate: fps, avc: { format: 'avc' }, latencyMode: 'quality', hardwareAcceleration: 'prefer-software' });
      if (support.supported) return codec;
    } catch { /* try the next profile */ }
  }
  return null;
}

async function aacSupported(): Promise<boolean> {
  try {
    const support = await AudioEncoder.isConfigSupported({ codec: AAC_CODEC, sampleRate: AUDIO_SAMPLE_RATE, numberOfChannels: AUDIO_CHANNELS, bitrate: AUDIO_BITRATE });
    return Boolean(support.supported);
  } catch { return false; }
}

// Offline WebCodecs engine: renders every frame on an exact 30fps timeline, encodes H.264 + AAC
// faster than realtime, and muxes a fast-start MP4. It needs no visible tab and never drops frames.
// Returns null when this browser cannot run the engine so the caller can fall back to MediaRecorder.
async function recordWithWebCodecs(product: Product, config: TemplateConfig, assets: TemplateAssets, options: RecordOptions): Promise<RecordResult | null> {
  if (!webCodecsAvailable()) return null;
  const size = frameSizeFor(config);
  const { width, height } = size;
  const duration = config.duration;
  const fps = options.fps ?? 30;
  if (config.music && !(await aacSupported())) return null;
  const codec = await pickAvcCodec(width, height, fps);
  if (!codec) return null;
  const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');

  const preset = PRESET_BY_ID[config.preset];
  let musicBuffer: AudioBuffer | null = null;
  if (config.music) {
    try { musicBuffer = await renderMusicBed(preset.audioStyle, preset.bpm, duration, AUDIO_SAMPLE_RATE); } catch { musicBuffer = null; }
    if (!musicBuffer || musicBuffer.length === 0) return null;
  }
  const hasAudio = Boolean(musicBuffer);
  const channels = hasAudio ? Math.min(AUDIO_CHANNELS, musicBuffer!.numberOfChannels) : 0;

  const target = new ArrayBufferTarget();
  const muxer: Mp4Muxer<MuxerTarget> = new Muxer({
    target,
    video: { codec: 'avc', width, height, frameRate: fps },
    ...(hasAudio ? { audio: { codec: 'aac' as const, numberOfChannels: channels, sampleRate: AUDIO_SAMPLE_RATE } } : {}),
    fastStart: 'in-memory',
  });

  let failure: Error | null = null;
  const fail = (error: unknown) => { if (!failure) failure = error instanceof Error ? error : new Error(String(error)); };
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => { try { muxer.addVideoChunk(chunk, meta); } catch (error) { fail(error); } },
    error: fail,
  });
  const audioEncoder = hasAudio ? new AudioEncoder({
    output: (chunk, meta) => { try { muxer.addAudioChunk(chunk, meta); } catch (error) { fail(error); } },
    error: fail,
  }) : null;

  try {
    videoEncoder.configure({ codec, width, height, bitrate: VIDEO_BITRATE, framerate: fps, avc: { format: 'avc' }, latencyMode: 'quality', hardwareAcceleration: 'prefer-software' });
    if (audioEncoder) audioEncoder.configure({ codec: AAC_CODEC, sampleRate: AUDIO_SAMPLE_RATE, numberOfChannels: channels, bitrate: AUDIO_BITRATE });

    const audioTask = (async () => {
      if (!audioEncoder || !musicBuffer) return;
      const chunkFrames = 4800;
      for (let offset = 0; offset < musicBuffer.length; offset += chunkFrames) {
        if (options.signal?.aborted) throw abortError();
        if (failure) throw failure;
        const frames = Math.min(chunkFrames, musicBuffer.length - offset);
        const data = new Float32Array(frames * channels);
        for (let channel = 0; channel < channels; channel++) {
          data.set(musicBuffer.getChannelData(channel).subarray(offset, offset + frames), channel * frames);
        }
        const audioData = new AudioData({
          format: 'f32-planar', sampleRate: AUDIO_SAMPLE_RATE, numberOfFrames: frames, numberOfChannels: channels,
          timestamp: Math.round((offset / AUDIO_SAMPLE_RATE) * 1_000_000), data,
        });
        audioEncoder.encode(audioData);
        audioData.close();
        if (audioEncoder.encodeQueueSize >= 8) await waitForDequeue(audioEncoder);
        else await yieldToUi();
      }
      await audioEncoder.flush();
    })();
    audioTask.catch(() => { /* surfaced when awaited below */ });

    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.');
    const totalFrames = Math.max(1, Math.round(duration * fps));
    const frameDurationUs = Math.round(1_000_000 / fps);

    for (let index = 0; index < totalFrames; index++) {
      if (options.signal?.aborted) throw abortError();
      if (failure) throw failure;
      const time = Math.min(duration, index / fps);
      drawFrame(ctx, size, product, config, assets, time, duration);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((index * 1_000_000) / fps), duration: frameDurationUs });
      videoEncoder.encode(frame, { keyFrame: index % (fps * 2) === 0 });
      frame.close();
      options.onProgress?.(Math.min(duration, (index + 1) / fps), duration);
      if (videoEncoder.encodeQueueSize >= 6) await waitForDequeue(videoEncoder);
      else if (index % 6 === 5) await yieldToUi();
    }
    await videoEncoder.flush();
    await audioTask;
    if (failure) throw failure;
    muxer.finalize();
  } finally {
    try { if (videoEncoder.state !== 'closed') videoEncoder.close(); } catch { /* ignore */ }
    try { if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close(); } catch { /* ignore */ }
  }

  const buffer = target.buffer;
  if (!buffer || buffer.byteLength < 1024) throw new Error('The video encoder returned an empty file.');
  const blob = new Blob([buffer], { type: 'video/mp4' });
  const poster = renderPoster(product, config, assets);
  return { blob, mime: 'video/mp4', extension: 'mp4', duration, width, height, hasAudio, poster, bytes: blob.size };
}

// Records a real 1080x1920 (or 1080x1350) video directly in the browser. Prefers the offline
// WebCodecs engine above (exact 30fps, faster than realtime). Falls back to realtime
// MediaRecorder capture when WebCodecs H.264/AAC encoding is unavailable in this browser.
export async function recordProductVideo(product: Product, config: TemplateConfig, assets: TemplateAssets, options: RecordOptions = {}): Promise<RecordResult> {
  if (options.signal?.aborted) throw abortError();
  try {
    const offline = await recordWithWebCodecs(product, config, assets, options);
    if (offline) return offline;
  } catch (error) {
    if (isAbort(error, options.signal)) throw error;
    console.warn('Offline H.264 encoding failed; falling back to realtime MediaRecorder.', error);
  }
  if (options.signal?.aborted) throw abortError();
  if (typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record video. Use Chrome or Edge.');
  const size = frameSizeFor(config);
  const duration = config.duration;
  const fps = options.fps ?? 30;
  const canvas = document.createElement('canvas'); canvas.width = size.width; canvas.height = size.height;
  const ctx = canvas.getContext('2d', { alpha: false }); if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.');
  // Render the opening frame before capture starts so the stream never begins blank.
  drawFrame(ctx, size, product, config, assets, 0, duration);
  const stream = canvas.captureStream(fps);

  let audioCtx: AudioContext | null = null; let music: { stop: () => void } | null = null; let hasAudio = false;
  if (config.music) {
    try {
      const Ctor: typeof AudioContext = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext as typeof AudioContext;
      audioCtx = new Ctor();
      if (audioCtx.state === 'suspended') await audioCtx.resume().catch(() => {});
      const destination = audioCtx.createMediaStreamDestination();
      music = scheduleMusicBed(audioCtx, destination, PRESET_BY_ID[config.preset].audioStyle, PRESET_BY_ID[config.preset].bpm, duration);
      for (const track of destination.stream.getAudioTracks()) stream.addTrack(track);
      hasAudio = destination.stream.getAudioTracks().length > 0;
    } catch { hasAudio = false; }
  }

  const mime = pickMimeType(hasAudio);
  const recorder = new MediaRecorder(stream, {
    ...(mime ? { mimeType: mime } : {}),
    videoBitsPerSecond: 4_600_000, audioBitsPerSecond: 128_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = event => { if (event.data && event.data.size > 0) chunks.push(event.data); };
  const finished = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error('The browser recorder stopped unexpectedly. Try closing other tabs and retrying.'));
  });

  const cleanup = () => {
    for (const track of stream.getTracks()) { try { track.stop(); } catch { /* ignore */ } }
    if (audioCtx) { try { void audioCtx.close(); } catch { /* ignore */ } }
  };

  return await new Promise<RecordResult>((resolve, reject) => {
    let stopped = false; let raf = 0; let timer = 0; let deadline = 0;
    const stop = (cancelled = false) => {
      if (stopped) return; stopped = true;
      clearInterval(timer); cancelAnimationFrame(raf);
      options.signal?.removeEventListener('abort', onAbort);
      try { music?.stop(); } catch { /* ignore */ }
      try { if (recorder.state !== 'inactive') recorder.stop(); } catch { /* ignore */ }
      if (cancelled) {
        cleanup();
        // Give MediaRecorder a beat to flush, then reject.
        void finished.catch(() => {}).finally(() => reject(abortError()));
      }
    };
    const onAbort = () => stop(true);
    options.signal?.addEventListener('abort', onAbort, { once: true });

    try { recorder.start(); } catch (error) { cleanup(); reject(error instanceof Error ? error : new Error('Recording could not start.')); return; }
    const startAt = performance.now();
    const holdMs = 180;
    deadline = startAt + duration * 1000 + holdMs + 6000;
    const renderAt = (elapsedMs: number) => {
      const time = Math.min(duration, Math.max(0, elapsedMs / 1000));
      drawFrame(ctx, size, product, config, assets, time, duration);
    };
    let lastDraw = -1;
    const tick = () => {
      if (stopped) return;
      const elapsed = performance.now() - startAt;
      if (elapsed - lastDraw >= 1000 / fps - 2 || lastDraw < 0) { lastDraw = elapsed; renderAt(elapsed); }
      options.onProgress?.(Math.min(duration, elapsed / 1000), duration);
      if (elapsed >= duration * 1000 + holdMs || performance.now() > deadline) stop(false);
    };
    const frame = () => {
      if (stopped) return;
      const elapsed = performance.now() - startAt;
      if (elapsed - lastDraw >= 1000 / fps - 2) { lastDraw = elapsed; renderAt(elapsed); }
      options.onProgress?.(Math.min(duration, elapsed / 1000), duration);
      if (performance.now() > deadline) { stop(false); return; }
      raf = requestAnimationFrame(frame);
    };
    timer = window.setInterval(tick, 1000 / fps);
    raf = requestAnimationFrame(frame);

    void finished.then(() => {
      cleanup();
      const renderedAt = Math.max(0, performance.now() - startAt);
      if (renderedAt < duration * 800 && chunks.length === 0) { reject(new Error('The browser returned an empty recording. Try again.')); return; }
      const firstMime = chunks[0]?.type || recorder.mimeType || mime || 'video/mp4';
      const baseMime = firstMime.split(';')[0].trim();
      const blob = new Blob(chunks, { type: baseMime });
      if (!blob.size) { reject(new Error('The browser returned an empty recording. Try again.')); return; }
      const extension: 'mp4' | 'webm' = baseMime.includes('mp4') ? 'mp4' : 'webm';
      const poster = renderPoster(product, config, assets);
      resolve({ blob, mime: baseMime, extension, duration, width: size.width, height: size.height, hasAudio, poster, bytes: blob.size });
    }).catch(error => { cleanup(); reject(error instanceof Error ? error : new Error('Recording failed.')); });
  });
}
