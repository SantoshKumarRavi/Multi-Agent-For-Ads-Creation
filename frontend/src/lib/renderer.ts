import { PRESET_BY_ID, formatDimensions, type TemplateConfig } from './templates';
import { discountPercent, formatMoney, proxiedImage, type Product } from './catalog';

export type TemplateAssets = { image: HTMLImageElement | null; logo: HTMLImageElement | null; imageFailed: boolean };
export type FrameSize = { width: number; height: number };

export const FONT_DISPLAY = '"Archivo Variable", "Archivo", "Inter Variable", Arial, sans-serif';
export const FONT_BODY = '"Inter Variable", "Inter", Arial, sans-serif';
export const FONT_SERIF = '"Instrument Serif", Georgia, serif';

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOutCubic = (value: number) => 1 - Math.pow(1 - clamp01(value), 3);
const easeInCubic = (value: number) => Math.pow(clamp01(value), 3);
const easeOutExpo = (value: number) => { const x = clamp01(value); return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x); };
const easeInOut = (value: number) => { const x = clamp01(value); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const easeOutBack = (value: number) => { const x = clamp01(value); const c1 = 1.70158; const c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = (hex || '#000000').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(char => char + char).join('') : clean.padEnd(6, '0').slice(0, 6);
  return { r: parseInt(full.slice(0, 2), 16) || 0, g: parseInt(full.slice(2, 4), 16) || 0, b: parseInt(full.slice(4, 6), 16) || 0 };
}
function rgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha))})`;
}
function luminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
function mixHex(a: string, b: string, t: number): string {
  const x = hexToRgb(a), y = hexToRgb(b), p = clamp01(t);
  const to = (n: number) => Math.round(n).toString(16).padStart(2, '0');
  return `#${to(lerp(x.r, y.r, p))}${to(lerp(x.g, y.g, p))}${to(lerp(x.b, y.b, p))}`;
}
function contrastInk(background: string): string {
  return luminance(background) > 0.55 ? '#101211' : '#FFFFFF';
}

type TextOptions = {
  font: string; size: number; weight?: number; color: string; align?: CanvasTextAlign;
  maxWidth: number; maxLines?: number; lineHeight?: number; letterSpacing?: number;
  uppercase?: boolean; stroke?: string; strokeWidth?: number; shadow?: { color: string; blur: number; y: number };
};

function setFont(ctx: CanvasRenderingContext2D, font: string, weight: number, size: number): void {
  ctx.font = `${weight} ${size}px ${font}`;
}

function measureTracked(ctx: CanvasRenderingContext2D, text: string, letterSpacing: number): number {
  if (!letterSpacing) return ctx.measureText(text).width;
  let width = 0;
  for (const char of text) width += ctx.measureText(char).width + letterSpacing;
  return Math.max(0, width - letterSpacing);
}

function fillTracked(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, letterSpacing: number, align: CanvasTextAlign): number {
  const total = measureTracked(ctx, text, letterSpacing);
  let start = x;
  if (align === 'center') start = x - total / 2;
  else if (align === 'right') start = x - total;
  if (!letterSpacing) { ctx.textAlign = 'left'; ctx.fillText(text, start, y); return total; }
  ctx.textAlign = 'left';
  ctx.letterSpacing = `${letterSpacing}px`;
  ctx.fillText(text, start, y);
  ctx.letterSpacing = '0px';
  return total;
}

// Greedy word wrap that respects an explicit line budget and hard-breaks oversized words.
function wrapText(ctx: CanvasRenderingContext2D, raw: string, maxWidth: number): string[] {
  const words = raw.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !line) {
      if (!line && ctx.measureText(word).width > maxWidth * 1.4) {
        // Very long single token (e.g. SKU names): split by characters.
        let chunk = '';
        for (const char of word) {
          if (ctx.measureText(chunk + char).width > maxWidth && chunk) { lines.push(chunk); chunk = char; }
          else chunk += char;
        }
        line = chunk;
      } else line = candidate;
    } else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}

function fitLines(ctx: CanvasRenderingContext2D, text: string, font: string, weight: number, maxSize: number, minSize: number, maxWidth: number, maxLines: number, lineHeightRatio: number, maxHeight?: number) {
  let size = maxSize; let lines: string[] = [];
  for (let attempt = 0; attempt < 48; attempt++) {
    setFont(ctx, font, weight, size);
    lines = wrapText(ctx, text, maxWidth);
    const fitsHeight = !maxHeight || lines.length * size * lineHeightRatio <= maxHeight;
    if (lines.length <= maxLines && fitsHeight) break;
    if (size <= minSize) { lines = lines.slice(0, Math.max(1, Math.floor(maxHeight ? maxHeight / (size * lineHeightRatio) : maxLines))); break; }
    size = Math.max(minSize, Math.floor(size * 0.93));
  }
  return { size, lines, lineHeight: size * lineHeightRatio };
}

function drawTextBlock(ctx: CanvasRenderingContext2D, raw: string, x: number, y: number, opts: TextOptions, animate?: { progress: number; stagger?: number; rise?: number; mode?: 'up' | 'mask' }): number {
  const text = opts.uppercase ? raw.toUpperCase() : raw;
  setFont(ctx, opts.font, opts.weight ?? 800, opts.size);
  const lines = wrapText(ctx, text, opts.maxWidth).slice(0, opts.maxLines ?? 99);
  const lh = opts.size * (opts.lineHeight ?? 1.02);
  const spacing = opts.letterSpacing ?? 0;
  ctx.save();
  ctx.fillStyle = opts.color;
  ctx.textBaseline = 'alphabetic';
  if (opts.stroke && opts.strokeWidth) { ctx.strokeStyle = opts.stroke; ctx.lineWidth = opts.strokeWidth; ctx.lineJoin = 'round'; }
  if (opts.shadow) { ctx.shadowColor = opts.shadow.color; ctx.shadowBlur = opts.shadow.blur; ctx.shadowOffsetY = opts.shadow.y; }
  lines.forEach((line, index) => {
    const delay = animate ? Math.min(0.5, index * (animate.stagger ?? 0.09)) : 0;
    const local = animate ? easeOutCubic((animate.progress - delay) / Math.max(0.05, 1 - delay * 0.6)) : 1;
    if (local <= 0) return;
    const rise = (animate?.rise ?? opts.size * 0.6) * (1 - local);
    const lineY = y + index * lh + rise;
    ctx.save();
    if (animate?.mode === 'mask') {
      const align = opts.align ?? 'left';
      const maskX = align === 'center' ? x - opts.maxWidth / 2 - 24 : align === 'right' ? x - opts.maxWidth - 24 : x - 24;
      ctx.beginPath(); ctx.rect(maskX, y + index * lh - opts.size * 0.96, opts.maxWidth + 48, lh * 1.16); ctx.clip();
    }
    ctx.globalAlpha = Math.min(1, local * 1.25);
    if (opts.stroke && opts.strokeWidth) {
      if (spacing) { ctx.letterSpacing = `${spacing}px`; }
      ctx.textAlign = opts.align ?? 'left';
      ctx.lineWidth = opts.strokeWidth; ctx.strokeStyle = opts.stroke; ctx.strokeText(line, x, lineY);
      ctx.letterSpacing = '0px';
    }
    fillTracked(ctx, line, x, lineY, spacing, opts.align ?? 'left');
    ctx.restore();
  });
  ctx.restore();
  return y + lines.length * lh;
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius: number) {
  const r = Math.max(0, Math.min(radius, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function drawCover(ctx: CanvasRenderingContext2D, image: CanvasImageSource, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number, zoom = 1, focusY = 0.5, radius = 0) {
  const scale = Math.max(dw / sw, dh / sh) * zoom;
  const cw = dw / scale, ch = dh / scale;
  const sx = (sw - cw) / 2;
  const sy = Math.max(0, Math.min(sh - ch, (sh - ch) * focusY));
  ctx.save();
  if (radius > 0) { roundedRect(ctx, dx, dy, dw, dh, radius); ctx.clip(); }
  ctx.drawImage(image, sx, sy, cw, ch, dx, dy, dw, dh);
  ctx.restore();
}

function drawImagePlaceholder(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, accent: string, label: string) {
  ctx.save();
  const gradient = ctx.createLinearGradient(x, y, x + w, y + h);
  gradient.addColorStop(0, mixHex(accent, '#000000', 0.45)); gradient.addColorStop(1, mixHex(accent, '#111111', 0.8));
  ctx.fillStyle = gradient; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = rgba('#FFFFFF', 0.82); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  setFont(ctx, FONT_DISPLAY, 800, Math.max(28, Math.min(w, h) * 0.07));
  ctx.fillText(label.toUpperCase(), x + w / 2, y + h / 2);
  ctx.restore();
}

function verticalGradient(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, stops: [number, string][]) {
  const gradient = ctx.createLinearGradient(0, y, 0, y + h);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  ctx.fillStyle = gradient; ctx.fillRect(x, y, w, h);
}

function radialGlow(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, color: string, alpha: number) {
  const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  gradient.addColorStop(0, rgba(color, alpha)); gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient; ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
}

function drawBadge(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, opts: { bg: string; ink: string; size: number; scale?: number; rotate?: number; pill?: boolean; align?: 'left' | 'center' | 'right' }) {
  const scale = opts.scale ?? 1;
  if (scale <= 0.01) return;
  ctx.save();
  ctx.translate(x, y);
  if (opts.rotate) ctx.rotate(opts.rotate);
  ctx.scale(scale, scale);
  setFont(ctx, FONT_DISPLAY, 800, opts.size);
  const tracked = 0.8;
  const width = measureTracked(ctx, text, tracked) + opts.size * 1.15;
  const height = opts.size * 1.9;
  const left = opts.align === 'center' ? -width / 2 : opts.align === 'right' ? -width : 0;
  ctx.fillStyle = opts.bg;
  if (opts.pill) roundedRect(ctx, left, -height * 0.68, width, height, height / 2);
  else { roundedRect(ctx, left, -height * 0.68, width, height, height * 0.22); }
  ctx.fill();
  ctx.fillStyle = opts.ink; ctx.textBaseline = 'middle';
  fillTracked(ctx, text.toUpperCase(), left + width / 2, 0, tracked, 'center');
  ctx.restore();
  return width;
}

type SceneName = 'hook' | 'hero' | 'cta';
type SceneContext = {
  ctx: CanvasRenderingContext2D; w: number; h: number; unit: number;
  product: Product; config: TemplateConfig; assets: TemplateAssets;
  scene: SceneName; p: number; tSec: number; sceneSec: number;
  /** False while scenes are painted into transition buffers; chrome is drawn once per frame. */
  chrome?: boolean;
};

const SCENE_WINDOWS: { name: SceneName; start: number; end: number }[] = [
  { name: 'hook', start: 0, end: 0.3 },
  { name: 'hero', start: 0.26, end: 0.78 },
  { name: 'cta', start: 0.74, end: 1 },
];

type SceneState = {
  primary: { name: SceneName; local: number };
  incoming?: { name: SceneName; local: number };
  /** 0 → 1 push progress while two scenes overlap. */
  transition: number;
};

function localProgress(window: { start: number; end: number }, progress: number): number {
  return clamp01((progress - window.start) / (window.end - window.start));
}

// The windows overlap by 0.04 of the timeline. Inside an overlap the outgoing scene is pushed
// up by the incoming scene (a hard motion cut, never a ghosted dissolve of two layouts).
function sceneState(progress: number): SceneState {
  for (let i = 0; i < SCENE_WINDOWS.length - 1; i++) {
    const outgoing = SCENE_WINDOWS[i];
    const incoming = SCENE_WINDOWS[i + 1];
    const spanStart = incoming.start, spanEnd = outgoing.end;
    if (progress >= spanStart && progress < spanEnd) {
      return {
        primary: { name: outgoing.name, local: localProgress(outgoing, progress) },
        incoming: { name: incoming.name, local: localProgress(incoming, progress) },
        transition: clamp01((progress - spanStart) / (spanEnd - spanStart)),
      };
    }
  }
  const active = SCENE_WINDOWS.find(window => progress >= window.start && progress < window.end) ?? SCENE_WINDOWS[SCENE_WINDOWS.length - 1];
  return { primary: { name: active.name, local: localProgress(active, progress) }, transition: 0 };
}

function focusYFor(product: Product): number {
  return /bundle|cologne|perfume|parfum/i.test(`${product.productType || ''} ${product.title}`) ? 0.42 : 0.5;
}

function drawMotif(c: SceneContext, seedShift = 0) {
  const { ctx, w, h, config, p, scene } = c;
  const preset = PRESET_BY_ID[config.preset];
  const accent = config.accent;
  const ink = config.ink;
  const drift = p * (scene === 'cta' ? 1 : 1) + seedShift;
  ctx.save();
  if (preset.motif === 'beam') {
    ctx.save(); ctx.translate(w, 0); ctx.rotate(0.38);
    for (let i = 0; i < 4; i++) {
      const offset = ((drift * 0.6 + i * 0.28) % 1) * (h * 1.3) - h * 0.5;
      ctx.fillStyle = rgba(accent, i % 2 === 0 ? 0.09 : 0.05);
      ctx.fillRect(-w * 0.8, offset, w * 2.4, (i % 2 === 0 ? 56 : 22) * c.unit);
    }
    ctx.restore();
  } else if (preset.motif === 'rules') {
    const u = c.unit;
    ctx.strokeStyle = rgba(ink, 0.16); ctx.lineWidth = 2 * u;
    for (let i = 1; i <= 6; i++) {
      const y = Math.round((h / 7) * i) + 0.5;
      ctx.beginPath(); ctx.moveTo(56 * u, y); ctx.lineTo(w - 56 * u, y); ctx.stroke();
    }
    ctx.fillStyle = rgba(accent, 0.9);
    ctx.fillRect(56 * u, 56 * u, 96 * u, 10 * u);
    ctx.fillStyle = rgba(ink, 0.72); setFont(ctx, FONT_BODY, 600, 24 * u); ctx.textBaseline = 'alphabetic';
    fillTracked(ctx, `ISSUE ${String(11 + seedShift * 2).padStart(2, '0')}`, w - 56 * u, 72 * u, 3 * u, 'right');
  } else if (preset.motif === 'arc') {
    ctx.lineWidth = 3 * c.unit;
    for (let i = 0; i < 3; i++) {
      const radius = w * (0.52 + i * 0.14);
      ctx.strokeStyle = rgba(accent, 0.2 - i * 0.05);
      ctx.beginPath(); ctx.arc(w * 0.92, h * 0.9, radius, Math.PI * 1.02 + drift * 0.25, Math.PI * 1.72 + drift * 0.25); ctx.stroke();
    }
    radialGlow(ctx, w * 0.15, h * 0.12, w * 0.7, accent, 0.12);
  } else if (preset.motif === 'blocks') {
    ctx.save(); ctx.translate(w, h);
    const shift = easeInOut(p) * 24;
    ctx.fillStyle = rgba('#2449FF', 0.95);
    roundedRect(ctx, -w * 0.34 - shift, -h * 0.34, w * 0.5, w * 0.5, 72 * c.unit); ctx.fill();
    ctx.fillStyle = rgba(accent, 0.95);
    roundedRect(ctx, -w * 0.2 + shift, -h * 0.5, w * 0.34, w * 0.34, 58 * c.unit); ctx.fill();
    ctx.restore();
  } else {
    ctx.strokeStyle = rgba(ink, 0.07); ctx.lineWidth = 2 * c.unit;
    const step = w / 9;
    for (let x = step; x < w; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = step; y < h; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    ctx.strokeStyle = rgba(accent, 0.85); ctx.lineWidth = 6 * c.unit; const mark = 46 * c.unit; const m0 = 48 * c.unit;
    ctx.beginPath(); ctx.moveTo(m0, m0 + mark); ctx.lineTo(m0, m0); ctx.lineTo(m0 + mark, m0); ctx.stroke();
  }
  ctx.restore();
}

function imageBox(c: SceneContext): { x: number; y: number; w: number; h: number; radius: number; full: boolean } {
  const preset = PRESET_BY_ID[c.config.preset];
  if (preset.imageStyle === 'fullbleed') return { x: 0, y: 0, w: c.w, h: c.h, radius: 0, full: true };
  if (c.h / c.w < 1.15) {
    // Square DPAs use a horizontal product-left / copy-right composition so the square product photo is never cropped.
    const size = 462 * c.unit;
    return { x: 64 * c.unit, y: 208 * c.unit, w: size, h: size, radius: (preset.imageStyle === 'split' ? 40 : 48) * c.unit, full: false };
  }
  const tall = c.h / c.w > 1.6;
  if (preset.imageStyle === 'split') {
    const y = c.unit * 196; const h = (tall ? 1010 : 700) * c.unit; return { x: 64 * c.unit, y, w: c.w - 128 * c.unit, h, radius: 40 * c.unit, full: false };
  }
  const y = c.unit * 156; const h = (tall ? 1090 : 760) * c.unit; return { x: 68 * c.unit, y, w: c.w - 136 * c.unit, h, radius: 52 * c.unit, full: false };
}

function drawProductImage(c: SceneContext, opts: { zoom?: number; dy?: number; scale?: number; dx?: number; darken?: number } = {}) {
  const { ctx, product, assets } = c;
  const box = imageBox(c);
  const focus = focusYFor(product);
  ctx.save();
  ctx.translate(box.x + box.w / 2 + (opts.dx ?? 0), box.y + box.h / 2 + (opts.dy ?? 0));
  const zoom = opts.zoom ?? 1; const scale = opts.scale ?? 1;
  ctx.scale(scale, scale);
  const x = -box.w / 2, y = -box.h / 2;
  if (!box.full && box.radius) {
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.22)'; ctx.shadowBlur = 60 * c.unit; ctx.shadowOffsetY = 28 * c.unit;
    ctx.fillStyle = mixHex(c.config.background, c.config.ink, 0.08); roundedRect(ctx, x, y, box.w, box.h, box.radius); ctx.fill(); ctx.restore();
  }
  if (assets.image && assets.image.naturalWidth > 0) {
    drawCover(ctx, assets.image, assets.image.naturalWidth, assets.image.naturalHeight, x, y, box.w, box.h, zoom, focus, box.radius);
  } else {
    ctx.save(); if (box.radius) { roundedRect(ctx, x, y, box.w, box.h, box.radius); ctx.clip(); }
    drawImagePlaceholder(ctx, x, y, box.w, box.h, c.config.accent, product.vendor || c.config.brandName || 'Product');
    ctx.restore();
  }
  if (box.full && (opts.darken ?? 0) > 0) {
    ctx.fillStyle = rgba('#000000', opts.darken ?? 0); ctx.fillRect(x, y, box.w, box.h);
  }
  if (!box.full && PRESET_BY_ID[c.config.preset].imageStyle === 'split') {
    // Offset ink frame behind the split image for graphic depth.
    ctx.save(); ctx.strokeStyle = c.config.ink; ctx.lineWidth = 6; ctx.globalAlpha = 0.9;
    roundedRect(ctx, x + 22, y + 22, box.w, box.h, box.radius); ctx.stroke(); ctx.restore();
  }
  ctx.restore();
}

function fullbleedScrim(c: SceneContext, strength = 1) {
  const bg = c.config.background;
  verticalGradient(c.ctx, 0, 0, c.w, c.h - 1, [
    [0, rgba(bg, 0.9 * strength)], [0.16, rgba(bg, 0.58 * strength)], [0.36, rgba(bg, 0.08)],
    [0.52, rgba(bg, 0.48 * strength)], [0.72, rgba(bg, 0.93 * strength)], [1, bg],
  ]);
}

function drawBrandChip(c: SceneContext, dark = false) {
  if (c.chrome === false) return;
  const { ctx, config, unit, assets } = c;
  const color = dark ? config.ink : config.ink;
  ctx.save();
  if (assets.logo && assets.logo.naturalWidth > 0) {
    const h = unit * 58; const w = Math.min(unit * 240, h * (assets.logo.naturalWidth / assets.logo.naturalHeight));
    ctx.fillStyle = rgba(luminance(c.config.background) > 0.55 ? '#FFFFFF' : '#000000', 0.0);
    roundedRect(ctx, 84 * unit, 96 * unit, w + 32 * unit, h + 24 * unit, 18 * unit); ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fill();
    ctx.drawImage(assets.logo, 100 * unit, 108 * unit, w, h);
  } else {
    const label = (config.brandName || 'Your Brand').toUpperCase();
    setFont(ctx, FONT_DISPLAY, 800, unit * 30);
    const textW = measureTracked(ctx, label, 4 * unit);
    // Translucent screen-matched pill keeps the chip legible while scenes slide beneath it.
    roundedRect(ctx, 74 * unit, 90 * unit, textW + 72 * unit, 56 * unit, 28 * unit);
    ctx.fillStyle = rgba(config.background, 0.78); ctx.fill();
    ctx.fillStyle = config.accent; ctx.beginPath(); ctx.arc(96 * unit, 118 * unit, 9 * unit, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = color; ctx.textBaseline = 'middle';
    fillTracked(ctx, label, 120 * unit, 118 * unit, 4 * unit, 'left');
  }
  ctx.restore();
}

function drawSceneCounter(c: SceneContext, index: number, color?: string) {
  if (c.chrome === false) return;
  const { ctx, unit, config } = c;
  ctx.save(); ctx.fillStyle = color || rgba(config.ink, 0.72); ctx.textBaseline = 'middle';
  setFont(ctx, FONT_BODY, 700, unit * 24);
  fillTracked(ctx, `0${index} / 03`, c.w - 84 * unit, 118 * unit, 3 * unit, 'right');
  ctx.restore();
}

function drawFooterMeta(c: SceneContext, label: string, opts: { color?: string; y?: number; align?: CanvasTextAlign; x?: number } = {}) {
  if (c.chrome === false) return;
  const { ctx, unit, config } = c;
  ctx.save(); ctx.fillStyle = opts.color || rgba(config.ink, 0.7); ctx.textBaseline = 'middle';
  setFont(ctx, FONT_BODY, 600, unit * 24);
  fillTracked(ctx, label.toUpperCase(), opts.x ?? 84 * unit, opts.y ?? c.h - 84 * unit, 3.4 * unit, opts.align ?? 'left');
  ctx.restore();
}

function badgeFor(c: SceneContext): { text: string; bg: string; ink: string } | null {
  const { config, product } = c;
  if (config.badgeMode === 'none') return null;
  const accent = config.accent;
  if (config.badgeMode === 'discount') {
    const pct = discountPercent(product);
    if (pct) return { text: `SAVE ${pct}%`, bg: accent, ink: contrastInk(accent) };
    return { text: product.compareAtPrice ? 'DEAL' : 'NEW', bg: accent, ink: contrastInk(accent) };
  }
  if (config.badgeMode === 'new') return { text: 'NEW ARRIVAL', bg: accent, ink: contrastInk(accent) };
  return { text: 'BESTSELLER', bg: accent, ink: contrastInk(accent) };
}

function fitLabelWithEllipsis(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const words = text.split(/\s+/).filter(Boolean);
  for (let count = words.length - 1; count >= 1; count--) {
    const candidate = words.slice(0, count).join(' ').replace(/[.,;:!?\-–—]+$/, '') + '…';
    if (ctx.measureText(candidate).width <= maxWidth) return candidate;
  }
  let raw = text;
  while (raw.length > 1 && ctx.measureText(raw + '…').width > maxWidth) raw = raw.slice(0, -1);
  return raw.trimEnd() + '…';
}

function drawBenefitPill(c: SceneContext, text: string, x: number, y: number, opts: { align?: 'left' | 'center'; size?: number; scale?: number; maxWidth?: number } = {}) {
  if (!text.trim()) return;
  const { ctx, config, unit } = c;
  const size = opts.size ?? unit * 34;
  const scale = clamp01(opts.scale ?? 1); if (scale <= 0.01) return;
  ctx.save();
  setFont(ctx, FONT_BODY, 650, size);
  const maxW = opts.maxWidth ?? c.w - 200 * unit;
  // Shrink long benefit lines at word boundaries with an ellipsis instead of slicing mid-word.
  const maxTextW = Math.max(size * 5, maxW - size * 3.6);
  let label = fitLabelWithEllipsis(ctx, text.trim(), maxTextW);
  let tracked = 0.3 * unit;
  ctx.translate(x, y); ctx.scale(scale, scale);
  const textW = measureTracked(ctx, label, tracked);
  const padX = size * 1.15, dot = size * 0.5, gap = size * 0.62;
  const width = padX * 2 + dot + gap + textW; const height = size * 2.45;
  const left = opts.align === 'center' ? -width / 2 : 0;
  ctx.fillStyle = rgba(config.ink, luminance(config.background) > 0.55 ? 0.07 : 0.1);
  roundedRect(ctx, left, -height / 2, width, height, height / 2); ctx.fill();
  ctx.strokeStyle = rgba(config.ink, 0.14); ctx.lineWidth = 2; roundedRect(ctx, left, -height / 2, width, height, height / 2); ctx.stroke();
  ctx.fillStyle = config.accent; ctx.beginPath(); ctx.arc(left + padX + dot / 2, 0, dot * 0.42, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = config.ink; ctx.textBaseline = 'middle';
  fillTracked(ctx, label, left + padX + dot + gap, 0, tracked, 'left');
  ctx.restore();
}

function drawPriceRow(c: SceneContext, x: number, baseline: number, opts: { align?: 'left' | 'center'; size?: number; scale?: number; showSavePill?: boolean; maxWidth?: number } = {}) {
  const { ctx, config, product, unit } = c;
  let size = opts.size ?? unit * 124;
  const scale = clamp01(opts.scale ?? 1); if (scale <= 0.01) return;
  const cents = !Number.isInteger(product.price);
  const priceText = formatMoney(product.price, product.currency, { cents });
  const compare = product.compareAtPrice && product.compareAtPrice > product.price ? product.compareAtPrice : null;
  const compareText = compare ? formatMoney(compare, product.currency, { cents: !Number.isInteger(compare) }) : '';
  const pct = opts.showSavePill === false ? 0 : discountPercent(product);
  const maxWidth = opts.maxWidth ?? (c.w - 168 * unit) * (opts.align === 'center' ? 0.86 : 1);
  const metrics = (s: number) => {
    setFont(ctx, FONT_DISPLAY, 900, s);
    const priceW = measureTracked(ctx, priceText, -s * 0.02);
    setFont(ctx, FONT_BODY, 600, s * 0.4);
    const compareW = compareText ? ctx.measureText(compareText).width : 0;
    setFont(ctx, FONT_DISPLAY, 800, s * 0.21);
    const saveLabelW = pct ? measureTracked(ctx, `SAVE ${pct}%`, unit) : 0;
    const badgeW = pct ? saveLabelW + s * 0.26 : 0;
    const gap = s * 0.22;
    const total = priceW + (compareText ? gap + compareW : 0) + (badgeW ? gap * 1.4 + badgeW : 0);
    return { priceW, compareW, badgeW, gap, total };
  };
  let m = metrics(size);
  if (m.total > maxWidth) { size = Math.max(unit * 44, size * (maxWidth / m.total)); m = metrics(size); }
  ctx.save();
  const startX = opts.align === 'center' ? x - m.total / 2 : x;
  ctx.translate(startX + m.total / 2, baseline - size * 0.36); ctx.scale(scale, scale); ctx.translate(-(startX + m.total / 2), -(baseline - size * 0.36));
  ctx.textBaseline = 'alphabetic';
  setFont(ctx, FONT_DISPLAY, 900, size); ctx.fillStyle = config.ink;
  ctx.save(); ctx.letterSpacing = `${-size * 0.02}px`; ctx.textAlign = 'left'; ctx.fillText(priceText, startX, baseline); ctx.restore();
  let cursor = startX + m.priceW + m.gap;
  if (compareText) {
    setFont(ctx, FONT_BODY, 600, size * 0.4); ctx.fillStyle = rgba(config.ink, 0.58); ctx.textAlign = 'left';
    ctx.fillText(compareText, cursor, baseline - size * 0.05);
    ctx.strokeStyle = config.accent === config.ink ? rgba(config.ink, 0.9) : config.accent; ctx.lineWidth = Math.max(3, size * 0.035); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(cursor - 4, baseline - size * 0.19); ctx.lineTo(cursor + m.compareW + 4, baseline - size * 0.19); ctx.stroke();
    cursor += m.compareW + m.gap * 1.4;
  }
  if (pct) {
    const padX = size * 0.13, h = size * 0.46;
    roundRectFill(ctx, cursor, baseline - h * 0.94, m.badgeW, h, h * 0.28, config.accent);
    ctx.fillStyle = contrastInk(config.accent); setFont(ctx, FONT_DISPLAY, 800, size * 0.21); ctx.textBaseline = 'middle';
    fillTracked(ctx, `SAVE ${pct}%`, cursor + padX, baseline - h * 0.94 + h * 0.52, unit, 'left');
  }
  ctx.restore();
}

function roundRectFill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string) {
  ctx.fillStyle = fill; roundedRect(ctx, x, y, w, h, r); ctx.fill();
}

function drawHookScene(c: SceneContext) {
  const { ctx, w, h, unit, config, product, sceneSec, p } = c;
  const preset = PRESET_BY_ID[config.preset];
  const full = preset.imageStyle === 'fullbleed';
  const serif = configHeadlineFont(c);
  const headlineIn = easeOutCubic(clamp01((p * sceneSec) / 0.7));
  const box = imageBox(c);
  ctx.fillStyle = config.background; ctx.fillRect(0, 0, w, h);
  if (!full) drawMotif(c);
  drawProductImage(c, {
    zoom: 1.02 + 0.05 * p,
    scale: full ? 1 : lerp(1.07, 1, easeOutExpo(clamp01((p * sceneSec) / 0.7))),
    dy: full ? 0 : lerp(unit * 70, 0, easeOutExpo(clamp01((p * sceneSec) / 0.7))),
  });
  if (full) { fullbleedScrim(c, 1); drawMotif(c); }
  drawBrandChip(c);
  drawSceneCounter(c, 1);

  const uppercase = preset.headlineCase === 'upper';
  const square = h / w < 1.15;
  const hook = config.hook.trim() || 'MEET YOUR NEW FAVORITE';
  if (full) {
    const regionTop = h * (square ? 0.38 : h < 1500 ? 0.42 : 0.46);
    const maxSize = (serif ? 182 : 158) * unit * (square ? 0.9 : h < 1500 ? 0.8 : 1);
    const fits = fitLines(ctx, uppercase ? hook.toUpperCase() : hook, serif, serif ? 400 : 900, maxSize, 92 * unit, w - 168 * unit, 4, serif ? 0.9 : 0.94, h * (square ? 0.3 : 0.27));
    setFont(ctx, serif, serif ? 400 : 900, fits.size);
    const topBaseline = regionTop + fits.size * 0.82;
    const end = drawTextBlock(ctx, hook, 84 * unit, topBaseline, {
      font: serif, size: fits.size, weight: serif ? 400 : 900, color: config.ink, align: 'left',
      maxWidth: w - 168 * unit, maxLines: 4, lineHeight: serif ? 0.9 : 0.94, uppercase, letterSpacing: serif ? 0 : -fits.size * 0.028,
    }, { progress: headlineIn, stagger: 0.12, rise: fits.size * 0.5, mode: 'mask' });
    drawBenefitPill(c, config.benefitLine, 84 * unit, Math.min(h - unit * (square ? 206 : 230), end + unit * 34), { scale: easeOutCubic(clamp01((p * sceneSec - 0.35) / 0.5)) });
    drawFooterMetaForScene(c);
  } else if (square) {
    const colX = 572 * unit; const colW = w - colX - 64 * unit;
    const top = 214 * unit;
    const maxSize = (serif ? 100 : 88) * unit;
    const fits = fitLines(ctx, uppercase ? hook.toUpperCase() : hook, serif, serif ? 400 : 900, maxSize, 48 * unit, colW, 4, serif ? 0.92 : 0.95, 372 * unit);
    const end = drawTextBlock(ctx, hook, colX, top + fits.size * 0.8, {
      font: serif, size: fits.size, weight: serif ? 400 : 900, color: config.ink,
      maxWidth: colW, maxLines: 4, lineHeight: serif ? 0.92 : 0.95, uppercase,
      letterSpacing: serif ? 0 : -fits.size * 0.022,
    }, { progress: headlineIn, stagger: 0.11, rise: fits.size * 0.45, mode: 'mask' });
    drawBenefitPill(c, config.benefitLine, colX, Math.min(710 * unit, end + 72 * unit), { scale: easeOutCubic(clamp01((p * sceneSec - 0.3) / 0.5)), size: unit * 30, maxWidth: colW });
    drawFooterMetaForScene(c);
  } else {
    const textTop = box.y + box.h + (h < 1500 ? unit * 96 : unit * 128);
    const maxSize = (serif ? 148 : 122) * unit * (h < 1500 ? 0.74 : 1);
    const maxHeight = h - textTop - unit * 280;
    const fits = fitLines(ctx, uppercase ? hook.toUpperCase() : hook, serif, serif ? 400 : 900, maxSize, 66 * unit, w - 168 * unit, 3, serif ? 0.92 : 0.95, maxHeight);
    const end = drawTextBlock(ctx, hook, 84 * unit, textTop + fits.size * 0.8, {
      font: serif, size: fits.size, weight: serif ? 400 : 900, color: config.ink,
      maxWidth: w - 168 * unit, maxLines: 3, lineHeight: serif ? 0.92 : 0.95, uppercase,
      letterSpacing: serif ? 0 : -fits.size * 0.022,
    }, { progress: headlineIn, stagger: 0.11, rise: fits.size * 0.45, mode: 'mask' });
    drawBenefitPill(c, config.benefitLine, 84 * unit, Math.min(h - unit * 196, end + unit * 36), { scale: easeOutCubic(clamp01((p * sceneSec - 0.3) / 0.5)) });
    drawFooterMetaForScene(c);
  }
}

function footerMetaForScene(c: SceneContext): { label: string; x: number; y?: number; align?: CanvasTextAlign }[] {
  const { w, h, unit, config, product, scene } = c;
  const full = PRESET_BY_ID[config.preset].imageStyle === 'fullbleed';
  if (scene === 'hook') {
    return product.title.trim() ? [{ label: product.title, x: w - 84 * unit, align: 'right' }] : [];
  }
  if (scene === 'hero') {
    if (full) {
      const items: { label: string; x: number; y?: number; align?: CanvasTextAlign }[] = [];
      const vendor = product.vendor || config.brandName;
      if (vendor) items.push({ label: vendor, x: 84 * unit, y: h - 84 * unit });
      if (product.storeUrl) items.push({ label: safeHost(product.storeUrl), x: w - 84 * unit, y: h - 84 * unit, align: 'right' });
      return items;
    }
    const host = product.storeUrl ? safeHost(product.storeUrl) : '';
    const brandKey = (config.brandName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const vendor = product.vendor && product.vendor.toLowerCase().replace(/[^a-z0-9]/g, '') !== brandKey ? product.vendor : '';
    const label = [vendor, host].filter(Boolean).join(' · ') || config.brandName;
    return label ? [{ label, x: 84 * unit, y: h - 84 * unit }] : [];
  }
  if (full) return [{ label: storeHost(product, config.brandName), x: w / 2, y: h - 84 * unit, align: 'center' }];
  return [{ label: `${formatMoney(product.price, product.currency, { cents: !Number.isInteger(product.price) })} · ${storeHost(product, config.brandName)}`, x: w / 2, y: h - 76 * unit, align: 'center' }];
}

function drawFooterMetaForScene(c: SceneContext) {
  for (const item of footerMetaForScene(c)) drawFooterMeta(c, item.label, { x: item.x, y: item.y, align: item.align });
}

function configHeadlineFont(c: SceneContext): string {
  return PRESET_BY_ID[c.config.preset].displayFont === 'serif' ? FONT_SERIF : FONT_DISPLAY;
}

function drawHeroScene(c: SceneContext) {
  const { ctx, w, h, unit, config, product, sceneSec, p } = c;
  const preset = PRESET_BY_ID[config.preset];
  const full = preset.imageStyle === 'fullbleed';
  const serif = configHeadlineFont(c);
  const box = imageBox(c);
  const compact = h < 1500;
  const square = h / w < 1.15;
  const t = p * sceneSec;
  ctx.fillStyle = config.background; ctx.fillRect(0, 0, w, h);
  if (!full) drawMotif(c, 0.4);
  drawProductImage(c, { zoom: 1.04 + 0.06 * p, scale: full ? 1 : 1 });
  if (full) { fullbleedScrim(c, 1); drawMotif(c, 0.4); }
  drawBrandChip(c);
  drawSceneCounter(c, 2);

  const badge = badgeFor(c);
  const badgeScale = easeOutBack(clamp01((t - 0.12) / 0.45));
  const pct = discountPercent(product);
  const badgeShowsDiscount = Boolean(badge && pct && badge.text === `SAVE ${pct}%`);
  if (badge) {
    if (full) drawBadge(ctx, badge.text, w - 150 * unit, h * (square ? 0.325 : compact ? 0.5 : 0.56), { bg: badge.bg, ink: badge.ink, size: unit * 46, scale: badgeScale, rotate: 0.07, align: 'right' });
    else drawBadge(ctx, badge.text, box.x + box.w - (square ? 38 : 46) * unit, box.y + (square ? 76 : 86) * unit, { bg: badge.bg, ink: badge.ink, size: unit * (square ? 38 : 44), scale: badgeScale, rotate: 0.05, align: 'right' });
  }

  const priceScale = easeOutCubic(clamp01((t - 0.1) / 0.5));
  if (full) {
    const priceBase = h - unit * (square ? 238 : compact ? 300 : 330);
    const titleRegionTop = h * (square ? 0.42 : compact ? 0.55 : 0.615);
    const maxTitleH = priceBase - unit * 118 - titleRegionTop;
    const fits = fitLines(ctx, product.title, serif, serif ? 400 : 850, (serif ? 128 : 104) * unit * (compact ? 0.82 : 1), 60 * unit, w - 168 * unit, 3, serif ? 0.93 : 0.98, maxTitleH);
    drawTextBlock(ctx, product.title, 84 * unit, titleRegionTop + fits.size * 0.82, {
      font: serif, size: fits.size, weight: serif ? 400 : 850, color: config.ink,
      maxWidth: w - 168 * unit, maxLines: 3, lineHeight: serif ? 0.93 : 0.98, letterSpacing: serif ? 0 : -fits.size * 0.015,
    }, { progress: clamp01((t - 0.05) / 0.5), stagger: 0.1, rise: fits.size * 0.35 });
    drawPriceRow(c, 84 * unit, priceBase, { scale: priceScale, size: unit * (compact ? 106 : 128), showSavePill: !badgeShowsDiscount });
    const benefitY = h - unit * (square ? 150 : 178);
    drawBenefitDotLine(c, config.benefitLine, 84 * unit, benefitY, easeOutCubic(clamp01((t - 0.4) / 0.5)));
    drawFooterMetaForScene(c);
  } else if (square) {
    const colX = 572 * unit; const colW = w - colX - 64 * unit;
    const titleTop = 230 * unit;
    const priceBase = 604 * unit;
    const fits = fitLines(ctx, product.title, serif, serif ? 400 : 850, (serif ? 82 : 70) * unit, 44 * unit, colW, 3, serif ? 0.93 : 0.98, 252 * unit);
    drawTextBlock(ctx, product.title, colX, titleTop + fits.size * 0.82, {
      font: serif, size: fits.size, weight: serif ? 400 : 850, color: config.ink,
      maxWidth: colW, maxLines: 3, lineHeight: serif ? 0.93 : 0.98, letterSpacing: serif ? 0 : -fits.size * 0.015,
    }, { progress: clamp01((t - 0.05) / 0.5), stagger: 0.1, rise: fits.size * 0.35 });
    drawPriceRow(c, colX, priceBase, { scale: priceScale, size: unit * 84, showSavePill: !badgeShowsDiscount, maxWidth: colW });
    drawFooterMetaForScene(c);
  } else {
    const titleTop = box.y + box.h + (compact ? unit * 88 : unit * 116);
    const priceBase = h - unit * (compact ? 238 : 292);
    const maxTitleH = priceBase - unit * 120 - titleTop;
    const fits = fitLines(ctx, product.title, serif, serif ? 400 : 850, (serif ? 126 : 104) * unit * (compact ? 0.78 : 1), 56 * unit, w - 168 * unit, 2, serif ? 0.93 : 0.98, maxTitleH);
    drawTextBlock(ctx, product.title, 84 * unit, titleTop + fits.size * 0.82, {
      font: serif, size: fits.size, weight: serif ? 400 : 850, color: config.ink,
      maxWidth: w - 168 * unit, maxLines: 2, lineHeight: serif ? 0.93 : 0.98, letterSpacing: serif ? 0 : -fits.size * 0.015,
    }, { progress: clamp01((t - 0.05) / 0.5), stagger: 0.1, rise: fits.size * 0.35 });
    drawPriceRow(c, 84 * unit, priceBase, { scale: priceScale, size: unit * (compact ? 92 : 116), showSavePill: !badgeShowsDiscount });
    if (!compact) drawBenefitDotLine(c, config.benefitLine, 84 * unit, h - unit * 162, easeOutCubic(clamp01((t - 0.4) / 0.5)));
    drawFooterMetaForScene(c);
  }
}

function drawBenefitDotLine(c: SceneContext, text: string, x: number, y: number, progress: number) {
  if (!text.trim()) return;
  const { ctx, config, unit } = c;
  const local = clamp01(progress); if (local <= 0) return;
  ctx.save();
  ctx.globalAlpha = local;
  setFont(ctx, FONT_BODY, 650, unit * 32);
  const label = fitLabelWithEllipsis(ctx, text.trim(), c.w - 250 * unit);
  ctx.fillStyle = config.accent; ctx.beginPath(); ctx.arc(x + unit * 14, y - unit * 11, unit * 13, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = contrastInk(config.accent); ctx.lineWidth = unit * 5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(x + unit * 7, y - unit * 11); ctx.lineTo(x + unit * 12.5, y - unit * 5.5); ctx.lineTo(x + unit * 21, y - unit * 17); ctx.stroke();
  ctx.fillStyle = config.ink; ctx.textBaseline = 'alphabetic';
  ctx.fillText(label, x + unit * 44, y);
  ctx.restore();
}

function safeHost(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

function storeHost(product: Product, brand: string): string {
  return safeHost(product.storeUrl || '') || brand.toLowerCase().replace(/[^a-z0-9]/g, '') + '.com';
}

function drawCtaButton(c: SceneContext, cx: number, cy: number, progress: number) {
  const { ctx, config, unit, tSec, w } = c;
  const local = easeOutBack(clamp01(progress)); if (local <= 0.02) return;
  const label = (config.cta || 'Shop now').trim().toUpperCase();
  const size = unit * 44;
  setFont(ctx, FONT_DISPLAY, 800, size);
  const tracked = 2.4 * unit;
  const textW = measureTracked(ctx, label, tracked);
  const height = unit * 140;
  const width = Math.min(w - 168 * unit, Math.max(unit * 440, textW + unit * 236));
  const pulse = 1 + 0.018 * Math.sin(tSec * Math.PI * 2 * 1.1);
  // Expanding confirmation ring behind the button.
  const ring = (tSec * 0.85) % 1;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = 0.35 * (1 - ring);
  ctx.strokeStyle = config.accent; ctx.lineWidth = unit * 5;
  roundedRect(ctx, -width / 2 - ring * unit * 34, -height / 2 - ring * unit * 34, width + ring * unit * 68, height + ring * unit * 68, height / 2 + ring * unit * 34); ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.translate(cx, cy); ctx.scale(local * pulse, local * pulse);
  const left = -width / 2, top = -height / 2;
  ctx.save(); ctx.shadowColor = rgba(config.accent, 0.5); ctx.shadowBlur = unit * 46; ctx.shadowOffsetY = unit * 12;
  roundRectFill(ctx, left, top, width, height, height / 2, config.accent);
  ctx.restore();
  ctx.fillStyle = contrastInk(config.accent); ctx.textBaseline = 'middle';
  const arrowX = left + width - unit * 74 + Math.sin(tSec * 6) * unit * 6;
  const textStart = left + (width - textW - unit * 62) / 2;
  fillTracked(ctx, label, textStart, unit * 4, tracked, 'left');
  ctx.strokeStyle = contrastInk(config.accent); ctx.lineWidth = unit * 6.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(arrowX - unit * 16, 2); ctx.lineTo(arrowX + unit * 12, 2); ctx.moveTo(arrowX + unit * 2, -unit * 13); ctx.lineTo(arrowX + unit * 15, 2); ctx.lineTo(arrowX + unit * 2, unit * 17); ctx.stroke();
  ctx.restore();
}

function drawCtaScene(c: SceneContext) {
  const { ctx, w, h, unit, config, product, sceneSec, p } = c;
  const preset = PRESET_BY_ID[config.preset];
  const full = preset.imageStyle === 'fullbleed';
  const serif = configHeadlineFont(c);
  const box = imageBox(c);
  const compact = h < 1500;
  const square = h / w < 1.15;
  const t = p * sceneSec;
  const uppercase = preset.headlineCase === 'upper';
  ctx.fillStyle = config.background; ctx.fillRect(0, 0, w, h);
  if (full) {
    drawProductImage(c, { zoom: 1.08 + 0.05 * p, scale: 1, darken: 0.32 });
    const bg = config.background;
    verticalGradient(ctx, 0, 0, w, h, [[0, rgba(bg, 0.86)], [0.35, rgba(bg, 0.62)], [0.7, rgba(bg, 0.9)], [1, rgba(bg, 0.98)]]);
    radialGlow(ctx, w / 2, h * 0.58, w * 0.85, config.accent, 0.16);
    drawMotif(c, 0.8);
  } else {
    drawMotif(c, 0.8);
    drawProductImage(c, { zoom: 1.05 + 0.05 * p, scale: 1 });
    radialGlow(ctx, w / 2, h * 0.86, w * 0.8, config.accent, 0.14);
  }
  drawBrandChip(c);
  drawSceneCounter(c, 3);

  const headline = (config.cta || 'Shop now').trim();
  const buttonIn = clamp01((t - 0.28) / 0.55);
  if (full) {
    const microY = h * (square ? 0.3 : compact ? 0.36 : 0.4);
    ctx.save(); ctx.globalAlpha = easeOutCubic(clamp01(t / 0.4)); ctx.fillStyle = config.accent; ctx.textBaseline = 'middle';
    setFont(ctx, FONT_BODY, 700, unit * 28); fillTracked(ctx, 'READY WHEN YOU ARE', w / 2, microY, 6, 'center'); ctx.restore();
    const maxSize = (serif ? 200 : 164) * unit * (square ? 0.82 : compact ? 0.8 : 1);
    const fits = fitLines(ctx, uppercase ? headline.toUpperCase() : headline, serif, serif ? 400 : 900, maxSize, 104 * unit, w - 160 * unit, 2, serif ? 0.9 : 0.94, h * 0.2);
    const blockH = fits.lines.length * fits.lineHeight;
    const top = microY + unit * 44;
    setFont(ctx, serif, serif ? 400 : 900, fits.size);
    drawTextBlock(ctx, headline, w / 2, top + fits.size * 0.78, {
      font: serif, size: fits.size, weight: serif ? 400 : 900, color: config.ink, align: 'center',
      maxWidth: w - 160 * unit, maxLines: 2, lineHeight: serif ? 0.9 : 0.94, uppercase, letterSpacing: serif ? 0 : -fits.size * 0.025,
    }, { progress: clamp01(t / 0.4), stagger: 0.1, rise: fits.size * 0.45, mode: 'mask' });
    const buttonY = top + blockH + unit * (square ? 92 : compact ? 104 : 128);
    drawCtaButton(c, w / 2, buttonY, buttonIn);
    const recapY = buttonY + unit * (square ? 104 : compact ? 128 : 152);
    if (recapY < h - unit * (square ? 186 : 210)) {
      const recap = `${product.title}${discountPercent(product) ? '' : ''}`;
      ctx.save(); ctx.globalAlpha = clamp01((t - 0.55) / 0.4); ctx.fillStyle = rgba(config.ink, 0.78); ctx.textAlign = 'center';
      setFont(ctx, FONT_BODY, 600, unit * 31);
      let line = recap; while (ctx.measureText(line).width > w - 180 * unit && line.length > 12) line = line.slice(0, -2).trimEnd();
      if (line !== recap) line += '…';
      ctx.fillText(`${line} · ${formatMoney(product.price, product.currency, { cents: !Number.isInteger(product.price) })}`, w / 2, recapY);
      ctx.restore();
    }
    drawBenefitDotLineCentered(c, config.benefitLine, h - unit * (square ? 156 : 168), clamp01((t - 0.45) / 0.4));
    drawFooterMetaForScene(c);
  } else if (square) {
    const colX = 572 * unit; const colW = w - colX - 64 * unit;
    const top = 226 * unit;
    const maxSize = (serif ? 92 : 80) * unit;
    const fits = fitLines(ctx, uppercase ? headline.toUpperCase() : headline, serif, serif ? 400 : 900, maxSize, 46 * unit, colW, 2, serif ? 0.9 : 0.94, 220 * unit);
    drawTextBlock(ctx, headline, colX, top + fits.size * 0.78, {
      font: serif, size: fits.size, weight: serif ? 400 : 900, color: config.ink,
      maxWidth: colW, maxLines: 2, lineHeight: serif ? 0.9 : 0.94, uppercase, letterSpacing: serif ? 0 : -fits.size * 0.025,
    }, { progress: clamp01(t / 0.4), stagger: 0.11, rise: fits.size * 0.4, mode: 'mask' });
    drawCtaButton(c, w / 2, 800 * unit, buttonIn);
    drawFooterMetaForScene(c);
  } else {
    const top = box.y + box.h + (compact ? unit * 84 : unit * 112);
    const maxSize = (serif ? 166 : 140) * unit * (compact ? 0.66 : 1);
    const maxH = (h - top) - unit * (compact ? 300 : 360);
    const fits = fitLines(ctx, uppercase ? headline.toUpperCase() : headline, serif, serif ? 400 : 900, maxSize, 72 * unit, w - 168 * unit, 2, serif ? 0.9 : 0.94, maxH);
    const end = drawTextBlock(ctx, headline, 84 * unit, top + fits.size * 0.78, {
      font: serif, size: fits.size, weight: serif ? 400 : 900, color: config.ink,
      maxWidth: w - 168 * unit, maxLines: 2, lineHeight: serif ? 0.9 : 0.94, uppercase, letterSpacing: serif ? 0 : -fits.size * 0.025,
    }, { progress: clamp01(t / 0.4), stagger: 0.11, rise: fits.size * 0.4, mode: 'mask' });
    const buttonY = Math.min(h - unit * (compact ? 208 : 236), end + unit * (compact ? 88 : 108));
    drawCtaButton(c, w / 2, buttonY, buttonIn);
    drawFooterMetaForScene(c);
  }
}

function drawBenefitDotLineCentered(c: SceneContext, text: string, y: number, progress: number) {
  if (!text.trim()) return;
  const { ctx, config, unit, w } = c;
  const local = clamp01(progress); if (local <= 0) return;
  ctx.save(); ctx.globalAlpha = local;
  setFont(ctx, FONT_BODY, 650, unit * 31);
  const label = fitLabelWithEllipsis(ctx, text.trim(), w - 260 * unit);
  const textW = ctx.measureText(label).width; const total = textW + unit * 44;
  const x = w / 2 - total / 2;
  ctx.fillStyle = config.accent; ctx.beginPath(); ctx.arc(x + unit * 12, y - unit * 11, unit * 12, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = contrastInk(config.accent); ctx.lineWidth = unit * 5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(x + unit * 6, y - unit * 11); ctx.lineTo(x + unit * 11, y - unit * 5.5); ctx.lineTo(x + unit * 19, y - unit * 17); ctx.stroke();
  ctx.fillStyle = rgba(config.ink, 0.9); ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  ctx.fillText(label, x + unit * 42, y);
  ctx.restore();
}

function paintScene(ctx: CanvasRenderingContext2D, size: FrameSize, product: Product, config: TemplateConfig, assets: TemplateAssets, scene: SceneName, local: number, duration: number, chrome = true, offsetY = 0) {
  const { width: w, height: h } = size;
  const window = SCENE_WINDOWS.find(entry => entry.name === scene)!;
  const sceneSec = (window.end - window.start) * duration;
  const context: SceneContext = { ctx, w, h, unit: w / 1080, product, config, assets, scene, p: local, sceneSec, tSec: local * sceneSec, chrome };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, offsetY);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.letterSpacing = '0px';
  if (scene === 'hook') drawHookScene(context);
  else if (scene === 'hero') drawHeroScene(context);
  else drawCtaScene(context);
  ctx.restore();
}

// Persistent overlay (brand chip, scene counter, footer meta) drawn once per frame so scene
// transitions never double-expose or collide two scenes' chrome. The brand chip stays anchored
// for the whole reel; the counter and footer labels fade around the scene swap.
function drawFrameChrome(ctx: CanvasRenderingContext2D, size: FrameSize, product: Product, config: TemplateConfig, assets: TemplateAssets, scene: SceneName, metaAlpha: number) {
  const { width: w, height: h } = size;
  const context: SceneContext = { ctx, w, h, unit: w / 1080, product, config, assets, scene, p: 0, sceneSec: 1, tSec: 0, chrome: true };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.letterSpacing = '0px';
  drawBrandChip(context);
  const meta = clamp01(metaAlpha);
  if (meta > 0.001) {
    ctx.save();
    ctx.globalAlpha = meta;
    drawSceneCounter(context, scene === 'hook' ? 1 : scene === 'hero' ? 2 : 3);
    drawFooterMetaForScene(context);
    ctx.restore();
  }
  ctx.restore();
}

// Draws one complete frame of the reel. Time is in seconds from 0..duration.
export function drawFrame(ctx: CanvasRenderingContext2D, size: FrameSize, product: Product, config: TemplateConfig, assets: TemplateAssets, time: number, duration: number) {
  const progress = clamp01(time / Math.max(0.1, duration));
  const sceneCtx = ctx;
  if (size.width !== ctx.canvas.width || size.height !== ctx.canvas.height) { ctx.canvas.width = size.width; ctx.canvas.height = size.height; }
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = config.background; ctx.fillRect(0, 0, size.width, size.height);
  const state = sceneState(progress);
  if (!state.incoming) {
    paintScene(ctx, size, product, config, assets, state.primary.name, state.primary.local, duration, false);
    drawFrameChrome(ctx, size, product, config, assets, state.primary.name, 1);
  } else {
    // Push transition: the outgoing scene slides up while the incoming scene rises from below.
    const eased = easeInOut(state.transition);
    const shift = size.height * eased;
    paintScene(ctx, size, product, config, assets, state.primary.name, state.primary.local, duration, false, -shift);
    paintScene(ctx, size, product, config, assets, state.incoming.name, state.incoming.local, duration, false, size.height - shift);
    const active = state.transition >= 0.5 ? state.incoming.name : state.primary.name;
    // Counter + footer fade out before the swap and fade back in after it; the brand chip stays anchored.
    const metaAlpha = state.transition < 0.5
      ? clamp01(1 - state.transition / 0.42)
      : clamp01((state.transition - 0.58) / 0.42);
    drawFrameChrome(ctx, size, product, config, assets, active, metaAlpha);
  }
  ctx.globalAlpha = 1;
}

export function previewTime(duration: number, startedAt: number): number {
  const elapsed = (performance.now() - startedAt) / 1000;
  return elapsed % duration;
}

export async function ensureStudioFonts(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  const loads = [
    document.fonts.load(`900 100px ${FONT_DISPLAY}`), document.fonts.load(`800 40px ${FONT_DISPLAY}`), document.fonts.load(`700 30px ${FONT_DISPLAY}`),
    document.fonts.load(`400 100px ${FONT_SERIF}`), document.fonts.load(`400 140px ${FONT_SERIF}`),
    document.fonts.load(`650 32px ${FONT_BODY}`), document.fonts.load(`600 24px ${FONT_BODY}`),
  ];
  try { await Promise.all(loads); } catch { /* fall back to system fonts */ }
}

function loadImageElement(src: string, timeoutMs = 12000): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    if (!src) { resolve(null); return; }
    const image = new Image();
    image.decoding = 'async';
    if (!src.startsWith('data:') && !src.startsWith('blob:')) image.crossOrigin = 'anonymous';
    let settled = false;
    const finish = (value: HTMLImageElement | null) => { if (settled) return; settled = true; clearTimeout(timer); resolve(value); };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    image.onload = () => finish(image.naturalWidth > 0 ? image : null);
    image.onerror = () => finish(null);
    image.src = src;
  });
}

// Loads a product's image (direct or via the same-origin proxy) and optional uploaded logo.
export async function loadTemplateAssets(product: Product, config: TemplateConfig, options: { preferLocal?: boolean } = {}): Promise<TemplateAssets> {
  const sources: string[] = [];
  const primary = options.preferLocal && product.localImage ? product.localImage : (product.imageUrl || product.imageLink || '');
  if (primary) sources.push(primary.startsWith('/') || primary.startsWith('data:') || primary.startsWith('blob:') ? primary : proxiedImage(primary));
  if (product.imageUrl && proxiedImage(product.imageUrl) !== sources[0]) sources.push(proxiedImage(product.imageUrl));
  if (product.imageLink && proxiedImage(product.imageLink) !== sources[0]) sources.push(proxiedImage(product.imageLink));
  for (const src of sources) {
    const image = await loadImageElement(src);
    if (image) {
      const logo = config.logoDataUrl ? await loadImageElement(config.logoDataUrl, 5000) : null;
      return { image, logo, imageFailed: false };
    }
  }
  const logo = config.logoDataUrl ? await loadImageElement(config.logoDataUrl, 5000) : null;
  return { image: null, logo, imageFailed: true };
}

export function frameSizeFor(config: TemplateConfig): FrameSize {
  const { width, height } = formatDimensions(config.format);
  return { width, height };
}
