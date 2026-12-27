import { useEffect, useState } from 'react';
import type { Product } from '../lib/catalog';
import type { TemplateConfig } from '../lib/templates';
import { loadTemplateAssets, type TemplateAssets } from '../lib/renderer';

const EMPTY_ASSETS: TemplateAssets = { image: null, logo: null, imageFailed: false };

// Loads and caches the product image + logo for canvas drawing. Re-runs only when the source
// image or logo changes, so color/headline edits stay instant while the browser previews.
export function useTemplateAssets(product: Product | null | undefined, config: TemplateConfig, preferLocal = true): TemplateAssets {
  const [assets, setAssets] = useState<TemplateAssets>(EMPTY_ASSETS);
  const key = product ? `${product.id}|${product.imageUrl}|${product.imageLink}|${config.logoDataUrl ? config.logoDataUrl.slice(0, 64) : ''}` : '';
  useEffect(() => {
    if (!product) { setAssets(EMPTY_ASSETS); return; }
    let cancelled = false;
    void loadTemplateAssets(product, config, { preferLocal }).then(result => { if (!cancelled) setAssets(result); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, preferLocal]);
  return assets;
}
