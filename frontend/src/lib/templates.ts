export type PresetId = 'volt' | 'editorial' | 'midnight' | 'citrus' | 'swiss';
export type BadgeMode = 'discount' | 'new' | 'best' | 'none';
export type VideoFormat = '9:16' | '4:5' | '1:1';

export type TemplateConfig = {
  preset: PresetId;
  brandName: string;
  accent: string;
  background: string;
  ink: string;
  hook: string;
  benefitLine: string;
  cta: string;
  badgeMode: BadgeMode;
  showPrice: boolean;
  showCompareAt: boolean;
  duration: number;
  format: VideoFormat;
  music: boolean;
  logoDataUrl: string;
};

export type PresetMeta = {
  id: PresetId;
  name: string;
  tagline: string;
  colors: { background: string; ink: string; accent: string; secondary: string };
  displayFont: 'display' | 'serif';
  headlineCase: 'upper' | 'sentence';
  imageStyle: 'fullbleed' | 'card' | 'split';
  motif: 'beam' | 'rules' | 'arc' | 'blocks' | 'grid';
  hook: string;
  benefitLine: string;
  cta: string;
  badgeMode: BadgeMode;
  bpm: number;
  audioStyle: 'pulse' | 'warm' | 'luxe' | 'pop' | 'minimal';
};

export const PRESETS: PresetMeta[] = [
  {
    id: 'volt', name: 'Volt Drop', tagline: 'Dark, electric, offer-first',
    colors: { background: '#0B0F0C', ink: '#FFFFFF', accent: '#B8FF3C', secondary: '#16311F' },
    displayFont: 'display', headlineCase: 'upper', imageStyle: 'fullbleed', motif: 'beam',
    hook: 'THE DROP IS LIVE', benefitLine: 'Free shipping over $50', cta: 'Shop the drop', badgeMode: 'discount',
    bpm: 120, audioStyle: 'pulse',
  },
  {
    id: 'editorial', name: 'Editorial', tagline: 'Warm paper, serif calm',
    colors: { background: '#F2EDE4', ink: '#1D1A15', accent: '#B9522C', secondary: '#D9CEBC' },
    displayFont: 'serif', headlineCase: 'sentence', imageStyle: 'card', motif: 'rules',
    hook: 'Consider it essential.', benefitLine: 'Thoughtfully made. Built to last.', cta: 'Explore the edit', badgeMode: 'new',
    bpm: 90, audioStyle: 'warm',
  },
  {
    id: 'midnight', name: 'Midnight', tagline: 'Deep navy, quiet luxury',
    colors: { background: '#090D18', ink: '#F4EDE2', accent: '#E4B45C', secondary: '#18233A' },
    displayFont: 'serif', headlineCase: 'sentence', imageStyle: 'fullbleed', motif: 'arc',
    hook: 'Quiet luxury. Loud results.', benefitLine: 'Complimentary shipping over $75', cta: 'Discover more', badgeMode: 'best',
    bpm: 100, audioStyle: 'luxe',
  },
  {
    id: 'citrus', name: 'Citrus Pop', tagline: 'Bright blocks, playful punch',
    colors: { background: '#FFF6E6', ink: '#101010', accent: '#FF5A2A', secondary: '#2449FF' },
    displayFont: 'display', headlineCase: 'upper', imageStyle: 'split', motif: 'blocks',
    hook: 'BIG COLOR. BIGGER MOOD.', benefitLine: 'Buy 2, save 20%', cta: 'Grab yours', badgeMode: 'discount',
    bpm: 126, audioStyle: 'pop',
  },
  {
    id: 'swiss', name: 'Swiss Grid', tagline: 'Clean grid, sharp typography',
    colors: { background: '#F4F4EF', ink: '#0B0B0B', accent: '#E32B2B', secondary: '#DDDDD5' },
    displayFont: 'display', headlineCase: 'upper', imageStyle: 'card', motif: 'grid',
    hook: 'BUILT DIFFERENT.', benefitLine: 'Designed for everyday.', cta: 'See the collection', badgeMode: 'none',
    bpm: 84, audioStyle: 'minimal',
  },
];

export const PRESET_BY_ID = Object.fromEntries(PRESETS.map(preset => [preset.id, preset])) as Record<PresetId, PresetMeta>;

export const DEFAULT_TEMPLATE: TemplateConfig = {
  preset: 'volt',
  brandName: 'Beardbrand',
  accent: PRESET_BY_ID.volt.colors.accent,
  background: PRESET_BY_ID.volt.colors.background,
  ink: PRESET_BY_ID.volt.colors.ink,
  hook: 'MEET YOUR NEW SIGNATURE',
  benefitLine: 'Free shipping over $50',
  cta: 'Shop now',
  badgeMode: 'discount',
  showPrice: true,
  showCompareAt: true,
  duration: 8,
  format: '9:16',
  music: true,
  logoDataUrl: '',
};

export const ACCENT_SWATCHES = ['#B8FF3C', '#3CE17D', '#FF5A2A', '#FFC83D', '#E4B45C', '#4C7DFF', '#E32B2B', '#D6FF5C', '#FFFFFF'];

export function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value);
}

export function applyPreset(id: PresetId, current: TemplateConfig): TemplateConfig {
  const preset = PRESET_BY_ID[id];
  return {
    ...current,
    preset: id,
    accent: preset.colors.accent,
    background: preset.colors.background,
    ink: preset.colors.ink,
    hook: preset.hook,
    benefitLine: preset.benefitLine,
    cta: preset.cta,
    badgeMode: preset.badgeMode,
  };
}

export function formatDimensions(format: VideoFormat): { width: number; height: number; label: string } {
  if (format === '4:5') return { width: 1080, height: 1350, label: '1080 × 1350 · 4:5' };
  if (format === '1:1') return { width: 1080, height: 1080, label: '1080 × 1080 · 1:1' };
  return { width: 1080, height: 1920, label: '1080 × 1920 · 9:16' };
}

export function isTemplateConfig(value: unknown): value is TemplateConfig {
  if (!value || typeof value !== 'object') return false;
  const config = value as Partial<TemplateConfig>;
  return Boolean(config.preset && PRESET_BY_ID[config.preset as PresetId] && typeof config.brandName === 'string' &&
    isHexColor(config.accent || '') && isHexColor(config.background || '') && isHexColor(config.ink || '') &&
    typeof config.hook === 'string' && typeof config.cta === 'string' && typeof config.duration === 'number');
}
