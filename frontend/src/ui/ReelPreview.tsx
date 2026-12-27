import { useEffect, useRef } from 'react';
import type { Product } from '../lib/catalog';
import type { TemplateConfig } from '../lib/templates';
import { drawFrame, frameSizeFor, type TemplateAssets } from '../lib/renderer';

type Props = {
  product: Product; config: TemplateConfig; assets: TemplateAssets; playing: boolean;
  className?: string; internalWidth?: number; loop?: boolean; onTime?: (time: number) => void;
};

// Live 9:16 / 4:5 canvas that plays the exact same frame renderer used for the recorded MP4.
export default function ReelPreview({ product, config, assets, playing, className, internalWidth = 540, loop = true, onTime }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onTimeRef = useRef(onTime); onTimeRef.current = onTime;
  const size = frameSizeFor(config);
  const width = internalWidth; const height = Math.round((internalWidth * size.height) / size.width);
  const aspect = `${size.width} / ${size.height}`;

  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false }); if (!ctx) return;
    const draw = (time: number) => {
      drawFrame(ctx, { width, height }, product, config, assets, time, config.duration);
      onTimeRef.current?.(time);
    };
    const still = Math.min(config.duration - 0.05, config.duration * 0.63);
    draw(still);
    if (!playing) return;
    let raf = 0; const start = performance.now();
    const frame = () => {
      const elapsed = (performance.now() - start) / 1000;
      const time = loop ? elapsed % config.duration : Math.min(config.duration, elapsed);
      draw(time);
      if (!loop && elapsed >= config.duration) return;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [product, config, assets, playing, width, height, loop]);

  return <canvas ref={canvasRef} className={className} style={{ aspectRatio: aspect, width: '100%', display: 'block' }} aria-label={`${product.title} video preview`} />;
}
