import { demoCatalog, type CatalogState } from './catalog';
import { DEFAULT_TEMPLATE, isTemplateConfig, type TemplateConfig } from './templates';

export const STORAGE_KEYS = {
  catalog: 'catalog-reels:catalog',
  template: 'catalog-reels:template',
  selected: 'catalog-reels:selected',
  step: 'catalog-reels:step',
};

function get(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function set(key: string, value: string): void {
  try { window.localStorage.setItem(key, value); } catch { /* private mode / quota */ }
}

function isValidCatalog(value: unknown): value is CatalogState {
  if (!value || typeof value !== 'object') return false;
  const c = value as Partial<CatalogState>;
  return typeof c.id === 'string' && typeof c.name === 'string' && Array.isArray(c.products) && c.products.length > 0 &&
    typeof c.products[0]?.title === 'string' && typeof c.products[0]?.price === 'number';
}

export function loadSavedCatalog(): CatalogState {
  const raw = get(STORAGE_KEYS.catalog);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (isValidCatalog(parsed)) return parsed;
    } catch { /* fall through to demo */ }
  }
  return demoCatalog();
}

export function saveCatalog(catalog: CatalogState): void {
  // Strip transient data-URL uploads only when payloads get too large for localStorage.
  try { set(STORAGE_KEYS.catalog, JSON.stringify(catalog)); } catch { /* ignore */ }
}

export function loadSavedTemplate(): TemplateConfig {
  const raw = get(STORAGE_KEYS.template);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (isTemplateConfig(parsed)) return { ...DEFAULT_TEMPLATE, ...parsed };
    } catch { /* fall through */ }
  }
  return { ...DEFAULT_TEMPLATE };
}

export function saveTemplate(config: TemplateConfig): void {
  set(STORAGE_KEYS.template, JSON.stringify(config));
}

export function loadSavedSelected(): string[] {
  const raw = get(STORAGE_KEYS.selected);
  if (!raw) return [];
  try { const parsed = JSON.parse(raw) as unknown; return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string') : []; }
  catch { return []; }
}

export function saveSelected(ids: string[]): void {
  set(STORAGE_KEYS.selected, JSON.stringify(ids));
}

export function loadSavedStep(): number {
  const raw = get(STORAGE_KEYS.step);
  const value = raw ? Number(raw) : 1;
  return Number.isFinite(value) && value >= 1 && value <= 4 ? value : 1;
}

export function saveStep(step: number): void {
  set(STORAGE_KEYS.step, String(step));
}
