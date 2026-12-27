import type { Product } from './catalog';
import type { TemplateConfig } from './templates';
import { drawFrame, frameSizeFor, type TemplateAssets } from './renderer';
import { scheduleMusicBed } from './audio';
import { PRESET_BY_ID } from './templates';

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

export function isMp4RecordingSupported(): boolean {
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

// Records a real 1080x1920 (or 1080x1350) video directly in the browser: canvas frames are
// captured in realtime at 30fps, a synthesized WebAudio music bed is muxed in, and MediaRecorder
// emits an H.264/AAC MP4 when the browser supports it (WebM fallback otherwise).
export async function recordProductVideo(product: Product, config: TemplateConfig, assets: TemplateAssets, options: RecordOptions = {}): Promise<RecordResult> {
  if (typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record video. Use Chrome or Edge.');
  if (options.signal?.aborted) throw abortError();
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
