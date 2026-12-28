import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowRight, Check, CheckCircle2, Clapperboard, FileUp, Layers, Link2, Loader2, Pause, Play,
  RotateCcw, Sparkles, UploadCloud, Wand2, X,
} from 'lucide-react';
import {
  buildCatalogAudit, demoCatalog, discountPercent, formatMoney, importCatalogFromUrl, MAX_BATCH_SKUS, parseCatalogCsv, proxiedImage, RENDER_CONCURRENCY,
  type CatalogSource, type CatalogState, type Product,
} from '../lib/catalog';
import {
  ACCENT_SWATCHES, applyPreset, formatDimensions, isHexColor, PRESET_BY_ID, PRESETS,
  type BadgeMode, type PresetId, type TemplateConfig, type VideoFormat,
} from '../lib/templates';
import {
  loadSavedCatalog, loadSavedSelected, loadSavedStep, loadSavedTemplate, saveCatalog, saveSelected, saveStep, saveTemplate,
} from '../lib/persist';
import { drawFrame, ensureStudioFonts, loadTemplateAssets, type TemplateAssets } from '../lib/renderer';
import { isMp4RecordingSupported, recordProductVideo } from '../lib/recorder';
import { deleteRender, listRenders, saveRender, updateRender, type RenderRecord, type RenderStatus } from '../lib/storage';
import { uploadPublicRender } from '../lib/studio-api';
import ReelPreview from './ReelPreview';
import { useTemplateAssets } from './useTemplateAssets';
import RenderStage, { type JobState } from './RenderStage';
import ExportStage from './ExportStage';

type Props = { onHome: () => void; onAudit: () => void };
type SourceTab = 'demo' | 'url' | 'upload' | 'paste';

const STEPS = [
  { n: 1, label: 'Catalog', hint: 'Import & pick SKUs' },
  { n: 2, label: 'Template', hint: 'Direct the creative' },
  { n: 3, label: 'Render & review', hint: 'Record real MP4s' },
  { n: 4, label: 'Publish & export', hint: 'Host + Meta feed' },
];

const SAMPLE_PASTE_CSV = [
  'handle,title,price,compare_at_price,currency,image_url,local_image,vendor,product_type',
  'bold-fortune-classic-beard-bundle,"Bold Fortune Classic Beard Bundle",119.85,141,USD,https://cdn.shopify.com/s/files/1/0209/0478/files/BFcombo_fix.jpg,/catalog/beardbrand/bold-fortune-classic-beard-bundle.jpg,Beardbrand,Bundles',
  'worn-denim-mens-cologne,"Worn Denim Men\'s Cologne",50,,USD,https://cdn.shopify.com/s/files/1/0209/0478/files/1.-Worn-Denim.jpg,/catalog/beardbrand/worn-denim-mens-cologne.jpg,Beardbrand,Eau de Parfum',
].join('\n');

function contrastFor(hex: string): string {
  const clean = hex.replace('#', ''); const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 0, g = parseInt(full.slice(2, 4), 16) || 0, b = parseInt(full.slice(4, 6), 16) || 0;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.55 ? '#101211' : '#FFFFFF';
}

function priceLine(product: Product): string {
  return formatMoney(product.price, product.currency, { cents: !Number.isInteger(product.price) });
}

function readFileText(file: File, maxBytes: number): Promise<string> {
  if (file.size > maxBytes) return Promise.reject(new Error(`Keep catalog files under ${(maxBytes / 1_000_000).toFixed(0)} MB (up to 100 products).`));
  return file.text();
}

function readFileDataUrl(file: File, maxBytes: number): Promise<string> {
  if (file.size > maxBytes) return Promise.reject(new Error('Keep the logo under 300 KB (PNG, JPG, WebP or SVG).'));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read that logo file.'));
    reader.readAsDataURL(file);
  });
}

export default function Studio({ onHome, onAudit }: Props) {
  const [catalog, setCatalog] = useState<CatalogState>(() => loadSavedCatalog());
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const cat = loadSavedCatalog();
    const saved = loadSavedSelected().filter(id => cat.products.some(product => product.id === id && product.available)).slice(0, MAX_BATCH_SKUS);
    return saved.length ? saved : cat.products.filter(product => product.available).slice(0, 3).map(product => product.id);
  });
  const [config, setConfig] = useState<TemplateConfig>(() => loadSavedTemplate());
  const [step, setStep] = useState<number>(() => loadSavedStep());
  const [renders, setRenders] = useState<RenderRecord[]>([]);
  const [sessionIds, setSessionIds] = useState<string[]>([]);
  const [jobs, setJobs] = useState<Record<string, JobState>>({});
  const [busy, setBusy] = useState(false);
  const [overallElapsed, setOverallElapsed] = useState(0);
  const [previewProductId, setPreviewProductId] = useState('');
  const [previewPlaying, setPreviewPlaying] = useState(true);
  const [sourceTab, setSourceTab] = useState<SourceTab>('demo');
  const [urlInput, setUrlInput] = useState('');
  const [pasteInput, setPasteInput] = useState('');
  const [importingUrl, setImportingUrl] = useState(false);
  const [importError, setImportError] = useState('');
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [importNotice, setImportNotice] = useState('');
  const [selectNotice, setSelectNotice] = useState('');
  const [logoError, setLogoError] = useState('');
  const [publishingIds, setPublishingIds] = useState<Record<string, boolean>>({});
  const [publishingAll, setPublishingAll] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rendersLoaded, setRendersLoaded] = useState(false);

  // Keep the active step visible in the horizontal mobile stepper whenever the studio advances.
  useEffect(() => {
    const active = document.querySelector<HTMLElement>('.studio-stepper .step-tab.active');
    active?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [step]);

  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const overallTimerRef = useRef<number | null>(null);
  const miniCanvases = useRef<Record<string, HTMLCanvasElement | null>>({});
  const mp4Ready = useMemo(() => isMp4RecordingSupported(), []);

  const available = useMemo(() => catalog.products.filter(product => product.available), [catalog]);
  const selectedProducts = useMemo(() => selectedIds.map(id => catalog.products.find(product => product.id === id)).filter((product): product is Product => Boolean(product && product.available)), [catalog, selectedIds]);
  const targets = useMemo(() => selectedProducts.slice(0, MAX_BATCH_SKUS), [selectedProducts]);
  const previewProduct = useMemo(() => catalog.products.find(product => product.id === previewProductId && product.available) || targets[0] || available[0] || catalog.products[0] || null, [catalog, previewProductId, targets, available]);
  const previewAssets = useTemplateAssets(previewProduct, config);
  const catalogProductIds = useMemo(() => new Set(catalog.products.map(product => product.id)), [catalog.products]);
  // Show both the reels recorded in this tab and earlier renders for the loaded catalog (restored from IndexedDB after a refresh).
  const sessionRecords = useMemo(() => renders.filter(record => sessionIds.includes(record.id) || catalogProductIds.has(record.productId)), [renders, sessionIds, catalogProductIds]);

  // Persist studio state on this device so a refresh never loses catalog, selection or design.
  useEffect(() => { saveCatalog(catalog); }, [catalog]);
  useEffect(() => { saveSelected(selectedIds); }, [selectedIds]);
  useEffect(() => { saveTemplate(config); }, [config]);
  useEffect(() => { saveStep(step); }, [step]);

  useEffect(() => {
    let cancelled = false;
    void listRenders().then(items => {
      if (cancelled) return;
      setRenders(items); setRendersLoaded(true);
      if (items.length === 0 && loadSavedStep() >= 3) setStep(1);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    setPreviewProductId(current => current && catalog.products.some(product => product.id === current && product.available) ? current : (selectedIds.find(id => available.some(product => product.id === id)) || available[0]?.id || catalog.products[0]?.id || ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog.id]);

  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  useEffect(() => () => {
    controllersRef.current.forEach(controller => controller.abort());
    if (overallTimerRef.current) clearInterval(overallTimerRef.current);
  }, []);

  const applyCatalog = useCallback((next: CatalogState, extra: { warnings?: string[]; notice?: string } = {}) => {
    setCatalog(next);
    const top = next.products.filter(product => product.available)
      .sort((a, b) => (discountPercent(b) ?? -1) - (discountPercent(a) ?? -1) || b.price - a.price).slice(0, 3).map(product => product.id);
    setSelectedIds(top);
    setPreviewProductId(top[0] || next.products[0]?.id || '');
    setImportWarnings(extra.warnings ?? []);
    setImportNotice(extra.notice ?? '');
    setImportError(''); setSelectNotice(''); setLogoError('');
    setJobs({}); setSessionIds([]);
  }, []);

  const toggleSelect = useCallback((product: Product) => {
    if (!product.available) return;
    setSelectNotice('');
    setSelectedIds(previous => {
      if (previous.includes(product.id)) { return previous.filter(id => id !== product.id); }
      if (previous.length >= MAX_BATCH_SKUS) { setSelectNotice(`Up to ${MAX_BATCH_SKUS} SKUs render per batch (${RENDER_CONCURRENCY} encoded in parallel at a time). Deselect one before adding another.`); return previous; }
      return [...previous, product.id];
    });
  }, []);

  const selectTopOffers = useCallback(() => {
    const top = [...available].sort((a, b) => (discountPercent(b) ?? -1) - (discountPercent(a) ?? -1) || b.price - a.price).slice(0, 3).map(product => product.id);
    setSelectedIds(top); setSelectNotice(''); setPreviewProductId(top[0] || previewProductId);
  }, [available, previewProductId]);

  const selectAllAvailable = useCallback(() => {
    const top = [...available].sort((a, b) => (discountPercent(b) ?? -1) - (discountPercent(a) ?? -1) || b.price - a.price).slice(0, MAX_BATCH_SKUS).map(product => product.id);
    setSelectedIds(top); setSelectNotice(''); setPreviewProductId(current => current || top[0] || '');
  }, [available]);

  async function handleImportUrl(event: React.FormEvent) {
    event.preventDefault();
    if (importingUrl) return;
    setImportError(''); setImportNotice('');
    if (!urlInput.trim()) { setImportError('Enter a store URL first, e.g. https://your-store.com.'); return; }
    setImportingUrl(true);
    try {
      const result = await importCatalogFromUrl(urlInput);
      applyCatalog(result.catalog, { warnings: result.warnings, notice: `Imported ${result.catalog.products.length} products from ${urlInput.trim()}.` });
    } catch (error) { setImportError(error instanceof Error ? error.message : 'Could not import that URL.'); }
    finally { setImportingUrl(false); }
  }

  async function handleCatalogFile(file: File | null | undefined) {
    if (!file) return;
    setImportError(''); setImportNotice('');
    try {
      if (!/\.csv$/i.test(file.name) && file.type && !/csv|text\/plain/i.test(file.type)) throw new Error('Upload a .csv product export (Shopify or generic columns).');
      const text = await readFileText(file, 2_000_000);
      const result = parseCatalogCsv(text, { name: file.name.replace(/\.csv$/i, '') || 'Uploaded catalog', source: 'upload', sourceLabel: `${file.name} · ${file.size > 1024 ? `${Math.round(file.size / 1024)} KB` : `${file.size} B`}` });
      applyCatalog(result.catalog, { warnings: result.warnings, notice: `Loaded ${result.catalog.products.length} products from ${file.name}.` });
    } catch (error) { setImportError(error instanceof Error ? error.message : 'That CSV could not be read.'); }
  }

  function handlePasteParse() {
    setImportError(''); setImportNotice('');
    try {
      if (!pasteInput.trim()) throw new Error('Paste a CSV (header row + products) or click "Load sample CSV" first.');
      const result = parseCatalogCsv(pasteInput, { name: 'Pasted CSV catalog', source: 'paste', sourceLabel: `${pasteInput.split(/\r?\n/).length - 1} rows pasted` });
      applyCatalog(result.catalog, { warnings: result.warnings, notice: `Parsed ${result.catalog.products.length} products from pasted CSV.` });
    } catch (error) { setImportError(error instanceof Error ? error.message : 'That CSV could not be parsed.'); }
  }

  function loadDemo() {
    const demo = demoCatalog();
    applyCatalog(demo, { notice: 'Beardbrand live snapshot loaded — 8 real products with bundled images, ready to render.' });
  }

  async function handleLogoFile(file: File | null | undefined) {
    if (!file) return;
    setLogoError('');
    try {
      const dataUrl = await readFileDataUrl(file, 300 * 1024);
      if (!/^data:image\/(png|jpeg|jpg|webp|svg\+xml);/i.test(dataUrl)) throw new Error('Use a PNG, JPG, WebP or SVG logo.');
      setConfig(current => ({ ...current, logoDataUrl: dataUrl }));
    } catch (error) { setLogoError(error instanceof Error ? error.message : 'Could not load that logo.'); }
  }

  const setColor = useCallback((key: 'background' | 'accent' | 'ink', value: string) => {
    if (!isHexColor(value)) return;
    setConfig(current => key === 'background' ? { ...current, background: value, ink: contrastFor(value) } : { ...current, [key]: value });
  }, []);

  const startRender = useCallback(async () => {
    if (busy) return;
    if (!targets.length) { setSelectNotice('Select at least one available SKU in the catalog first.'); setStep(1); return; }
    const list = targets; const snapshot: TemplateConfig = { ...config };
    await ensureStudioFonts();
    setBusy(true); setSessionIds([]); setOverallElapsed(0);
    setJobs(Object.fromEntries(list.map(product => [product.id, { status: 'queued', elapsed: 0 }])));
    setStep(3);
    const startedAt = performance.now();
    if (overallTimerRef.current) clearInterval(overallTimerRef.current);
    overallTimerRef.current = window.setInterval(() => setOverallElapsed((performance.now() - startedAt) / 1000), 150);
    const controllers = list.map(() => new AbortController());
    controllersRef.current = new Map(list.map((product, index) => [product.id, controllers[index]]));
    try {
      let assetsList: TemplateAssets[];
      try { assetsList = await Promise.all(list.map(product => loadTemplateAssets(product, snapshot, { preferLocal: true }))); }
      catch { assetsList = list.map(() => ({ image: null, logo: null, imageFailed: true })); }
      const worker = async () => {
        while (nextIndex < list.length) {
          const index = nextIndex++;
          const product = list[index]; const assets = assetsList[index]; const controller = controllers[index];
          setJobs(previous => ({ ...previous, [product.id]: { status: 'rendering', elapsed: 0 } }));
          let lastPush = 0; let lastMini = 0;
          try {
            const result = await recordProductVideo(product, snapshot, assets, {
              signal: controller.signal,
              onProgress: elapsed => {
                const now = performance.now();
                if (now - lastPush > 110) {
                  lastPush = now;
                  setJobs(previous => previous[product.id] ? { ...previous, [product.id]: { status: 'rendering', elapsed: Math.max(previous[product.id].elapsed, elapsed) } } : previous);
                }
                const canvas = miniCanvases.current[product.id];
                if (canvas && now - lastMini > 70) {
                  lastMini = now;
                  const ctx = canvas.getContext('2d', { alpha: false });
                  if (ctx) drawFrame(ctx, { width: canvas.width, height: canvas.height }, product, snapshot, assets, Math.min(snapshot.duration, elapsed), snapshot.duration);
                }
              },
            });
            const record: RenderRecord = {
              id: `${product.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, productId: product.id, title: product.title,
              price: product.price, compareAtPrice: product.compareAtPrice, currency: product.currency,
              imageUrl: product.imageUrl, imageLink: product.imageLink || product.imageUrl, storeUrl: product.storeUrl || '',
              vendor: product.vendor || snapshot.brandName, duration: snapshot.duration, width: result.width, height: result.height,
              mime: result.mime, extension: result.extension, bytes: result.bytes, hasAudio: result.hasAudio, poster: result.poster,
              blob: result.blob, preset: snapshot.preset, presetName: PRESET_BY_ID[snapshot.preset].name,
              createdAt: new Date().toISOString(), status: 'pending',
            };
            await saveRender(record);
            setRenders(previous => [record, ...previous.filter(item => item.id !== record.id)]);
            setSessionIds(previous => [...previous, record.id]);
            setJobs(previous => ({ ...previous, [product.id]: { status: 'done', elapsed: snapshot.duration } }));
          } catch (error) {
            const aborted = controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError') || (error instanceof Error && /abort|cancel/i.test(error.message));
            setJobs(previous => ({ ...previous, [product.id]: { status: aborted ? 'cancelled' : 'error', elapsed: previous[product.id]?.elapsed ?? 0, error: aborted ? undefined : (error instanceof Error ? error.message : 'Recording failed in this browser.') } }));
          }
        }
      };
      // Pool of parallel encoders: large catalog batches render 3 SKUs at a time instead of all at once.
      let nextIndex = 0;
      await Promise.all(Array.from({ length: Math.min(RENDER_CONCURRENCY, list.length) }, () => worker()));
    } finally {
      if (overallTimerRef.current) { clearInterval(overallTimerRef.current); overallTimerRef.current = null; }
      setOverallElapsed((performance.now() - startedAt) / 1000);
      controllersRef.current = new Map(); setBusy(false);
    }
  }, [busy, targets, config]);

  const cancelRenders = useCallback(() => { controllersRef.current.forEach(controller => controller.abort()); }, []);

  const publishRecord = useCallback(async (record: RenderRecord) => {
    setPublishingIds(previous => ({ ...previous, [record.id]: true }));
    try {
      const uploaded = await uploadPublicRender(record);
      const patch = { publicUrl: uploaded.url, hostedAt: new Date().toISOString(), cloudError: undefined };
      await updateRender(record.id, patch);
      setRenders(previous => previous.map(item => item.id === record.id ? { ...item, ...patch } : item));
    } catch (error) {
      const patch = { cloudError: error instanceof Error ? error.message : 'Publishing failed.' };
      await updateRender(record.id, patch);
      setRenders(previous => previous.map(item => item.id === record.id ? { ...item, ...patch } : item));
    } finally {
      setPublishingIds(previous => { const next = { ...previous }; delete next[record.id]; return next; });
    }
  }, []);

  const publishAll = useCallback(async (records: RenderRecord[]) => {
    if (publishingAll) return;
    setPublishingAll(true);
    for (const record of records) await publishRecord(record);
    setPublishingAll(false);
  }, [publishingAll, publishRecord]);

  const setStatus = useCallback(async (id: string, status: RenderStatus) => {
    const patch = { status };
    await updateRender(id, patch);
    setRenders(previous => previous.map(record => record.id === id ? { ...record, status } : record));
  }, []);

  const handleDelete = useCallback(async (id: string) => {
    await deleteRender(id);
    setRenders(previous => previous.filter(record => record.id !== id));
    setSessionIds(previous => previous.filter(item => item !== id));
  }, []);

  const handleCopy = useCallback(async (id: string, url: string) => {
    try { await navigator.clipboard.writeText(url); }
    catch {
      const area = document.createElement('textarea'); area.value = url; document.body.appendChild(area); area.select();
      try { document.execCommand('copy'); } catch { /* ignore */ } area.remove();
    }
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(current => current === id ? null : current), 1800);
  }, []);

  const audit = useMemo(() => buildCatalogAudit(catalog, targets.map(product => product.id), config.duration), [catalog, targets, config.duration]);

  function goStep(next: number) { setStep(next); window.scrollTo({ top: 0, behavior: 'smooth' }); }

  return (
    <div className="studio-app">
      <header className="studio-topbar">
        <div className="studio-top-left">
          <button type="button" className="brand ghost-brand" onClick={onHome} aria-label="Back to CatalogReels home">
            <span className="brand-mark"><Play size={14} fill="currentColor" /></span>
            <span className="brand-word">CATALOG<span>REELS</span></span>
          </button>
          <span className="topbar-divider" />
          <span className="studio-title">Instant Studio</span>
          <span className="topbar-pill"><span className="live-dot" /> {mp4Ready ? 'H.264 MP4 ready' : 'WebM fallback'}</span>
        </div>
        <div className="studio-top-right">
          <span className="autosave"><Check size={14} /> Autosaved on this device</span>
          <button type="button" className="btn small ghost" onClick={onAudit}><Sparkles size={15} /> Get catalog audit</button>
          <button type="button" className="btn small outline light" onClick={onHome}>Back to site</button>
        </div>
      </header>

      <div className="studio-stepper" role="tablist" aria-label="Studio steps">
        {STEPS.map(item => (
          <button key={item.n} type="button" role="tab" aria-selected={step === item.n} className={`step-tab ${step === item.n ? 'active' : ''} ${step > item.n ? 'done' : ''}`} onClick={() => goStep(item.n)}>
            <span className="step-num">{step > item.n ? <Check size={15} /> : item.n}</span>
            <span className="step-text"><strong>{item.label}</strong><em>{item.hint}</em></span>
          </button>
        ))}
      </div>

      <main className="studio-main">
        {step === 1 && (
          <section className="studio-step">
            <div className="step-head">
              <div>
                <p className="eyebrow">STEP 1 · CATALOG</p>
                <h1>Bring your catalog. <span className="serif accent">We'll do the rest.</span></h1>
                <p>Start with the live Beardbrand snapshot already loaded, import a public Shopify store URL, or bring your own CSV. Nothing needs an account.</p>
              </div>
              <div className="step-head-stats">
                <div><strong>{catalog.products.length}</strong><span>products</span></div>
                <div><strong>{available.length}</strong><span>available</span></div>
                <div><strong>{audit.discountedCount}</strong><span>with offers</span></div>
              </div>
            </div>

            <div className="source-panel">
              <div className="source-tabs" role="tablist" aria-label="Catalog source">
                <button type="button" className={sourceTab === 'demo' ? 'active' : ''} onClick={() => setSourceTab('demo')}><Sparkles size={15} /> Live demo catalog</button>
                <button type="button" className={sourceTab === 'url' ? 'active' : ''} onClick={() => setSourceTab('url')}><Link2 size={15} /> Import from store URL</button>
                <button type="button" className={sourceTab === 'upload' ? 'active' : ''} onClick={() => setSourceTab('upload')}><FileUp size={15} /> Upload CSV</button>
                <button type="button" className={sourceTab === 'paste' ? 'active' : ''} onClick={() => setSourceTab('paste')}><Clapperboard size={15} /> Paste CSV</button>
              </div>
              {sourceTab === 'demo' && (
                <div className="source-body demo-body">
                  <div>
                    <h3>Beardbrand · live Shopify snapshot <span className="source-tag">REAL DATA</span></h3>
                    <p>8 real products pulled from beardbrand.com — four discounted bundles and four grooming essentials. Images are bundled locally so previews and renders work instantly without network access.</p>
                  </div>
                  <button type="button" className="btn accent" onClick={loadDemo} disabled={catalog.source === 'demo' && catalog.id === 'demo-beardbrand'}>{catalog.source === 'demo' && catalog.id === 'demo-beardbrand' ? <><Check size={16} /> Demo catalog loaded</> : <><RotateCcw size={16} /> Reset to demo catalog</>}</button>
                </div>
              )}
              {sourceTab === 'url' && (
                <form className="source-body url-body" onSubmit={handleImportUrl}>
                  <div className="url-field">
                    <input value={urlInput} onChange={event => setUrlInput(event.target.value)} placeholder="https://your-store.com  or  https://your-store.com/products.json" aria-label="Store URL" inputMode="url" />
                    <button type="submit" className="btn accent" disabled={importingUrl}>{importingUrl ? <><Loader2 size={16} className="spin" /> Importing…</> : 'Import catalog'}</button>
                  </div>
                  <p className="source-hint">Public Shopify stores work directly. The server checks the URL is public HTTPS, fetches products.json or a CSV feed, and normalizes titles, prices, discounts and image links.</p>
                </form>
              )}
              {sourceTab === 'upload' && (
                <div className="source-body upload-body">
                  <label className="upload-drop">
                    <FileUp size={22} />
                    <span><strong>Choose a CSV export</strong> — Shopify product export or any CSV with title, price and image_url columns (up to 2 MB / 100 rows).</span>
                    <input type="file" accept=".csv,text/csv,text/plain" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void handleCatalogFile(file); }} />
                  </label>
                </div>
              )}
              {sourceTab === 'paste' && (
                <div className="source-body paste-body">
                  <textarea value={pasteInput} onChange={event => setPasteInput(event.target.value)} rows={5} spellCheck={false} placeholder="handle,title,price,compare_at_price,image_url&#10;my-product,My Product,49,60,https://cdn.shopify.com/...jpg" aria-label="Paste catalog CSV" />
                  <div className="paste-actions">
                    <button type="button" className="btn accent" onClick={handlePasteParse}>Parse pasted CSV</button>
                    <button type="button" className="btn ghost" onClick={() => setPasteInput(SAMPLE_PASTE_CSV)}>Load sample CSV</button>
                    <span className="source-hint">Quoted fields, BOM and CRLF are handled. A <code>local_image</code> column can point to same-origin paths.</span>
                  </div>
                </div>
              )}
              {importError && <p className="inline-alert"><AlertTriangle size={16} /> {importError}</p>}
              {importNotice && <p className="inline-ok"><CheckCircle2 size={16} /> {importNotice} <span className="source-note">{catalog.sourceLabel}</span></p>}
              {importWarnings.length > 0 && <ul className="warning-list">{importWarnings.slice(0, 4).map(warning => <li key={warning}>{warning}</li>)}{importWarnings.length > 4 && <li>+{importWarnings.length - 4} more warnings</li>}</ul>}
            </div>

            <div className="products-bar">
              <div>
                <h2>{catalog.name}</h2>
                <p>{selectedProducts.length} of {MAX_BATCH_SKUS} slots selected · {available.length} available SKUs · click products to select up to {MAX_BATCH_SKUS} for this batch</p>
              </div>
              <div className="products-bar-actions">
                <button type="button" className="btn small ghost" onClick={selectTopOffers}><Sparkles size={15} /> Top 3 offers</button>
                <button type="button" className="btn small ghost" onClick={selectAllAvailable} disabled={available.length === 0}><Layers size={15} /> Select all {Math.min(available.length, MAX_BATCH_SKUS)}</button>
                <button type="button" className="btn small ghost" onClick={() => { setSelectedIds([]); setSelectNotice(''); }} disabled={selectedIds.length === 0}>Clear</button>
              </div>
            </div>
            {selectNotice && <p className="inline-alert soft"><AlertTriangle size={15} /> {selectNotice}</p>}

            <div className="product-grid">
              {catalog.products.map(product => {
                const selected = selectedIds.includes(product.id);
                const pct = discountPercent(product);
                const imageSrc = proxiedImage(product.localImage || product.imageUrl);
                return (
                  <button
                    key={product.id} type="button" className={`product-card ${selected ? 'selected' : ''} ${!product.available ? 'unavailable' : ''}`}
                    onClick={() => toggleSelect(product)} aria-pressed={selected} title={product.available ? (selected ? 'Deselect' : 'Select for rendering') : 'Unavailable — skipped'}
                  >
                    <div className="product-thumb">
                      <img
                        src={imageSrc} alt="" loading="lazy"
                        onError={event => { const img = event.currentTarget; if (product.imageUrl && !img.dataset.fallback) { img.dataset.fallback = '1'; img.src = product.imageUrl; } }}
                      />
                      {pct && <span className="thumb-badge">SAVE {pct}%</span>}
                      {!product.available && <span className="thumb-oos">UNAVAILABLE</span>}
                      <span className="thumb-check">{selected ? <Check size={15} strokeWidth={3} /> : null}</span>
                    </div>
                    <div className="product-info">
                      <span className="product-type">{product.vendor || 'Catalog'} · {product.productType || 'Product'}</span>
                      <strong>{product.title}</strong>
                      <div className="product-price">
                        <b>{priceLine(product)}</b>
                        {product.compareAtPrice && product.compareAtPrice > product.price && <s>{formatMoney(product.compareAtPrice, product.currency, { cents: !Number.isInteger(product.compareAtPrice) })}</s>}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="step-footer">
              <button type="button" className="btn accent large" onClick={() => goStep(2)} disabled={targets.length === 0}>Continue to template <ArrowRight size={17} /></button>
              <span className="mini-note">{targets.length === 0 ? 'Select at least one available SKU to continue.' : `${targets.length} reel${targets.length === 1 ? '' : 's'} queued for this batch · est. ~${audit.estimatedRenderSeconds}s with ${config.duration}s duration.`}</span>
            </div>
          </section>
        )}

        {step === 2 && (
          <section className="studio-step">
            <div className="step-head">
              <div>
                <p className="eyebrow">STEP 2 · TEMPLATE &amp; SCRIPT</p>
                <h1>Pick a look. <span className="serif accent">Make it yours.</span></h1>
                <p>The phone preview runs the exact frame renderer used to record the MP4 — typography, motion, badge and music all match the final file.</p>
              </div>
              <div className="preview-summary">
                <span><Check size={14} /> {formatDimensions(config.format).label}</span>
                <span><Check size={14} /> {config.duration}s · 30fps</span>
                <span><Check size={14} /> {config.music ? 'Synth music bed' : 'Silent video'}</span>
              </div>
            </div>

            <div className="template-layout">
              <div className="preview-column">
                <div className="preview-phone-wrap">
                  <div className="preview-frame">
                    {previewProduct
                      ? <ReelPreview product={previewProduct} config={config} assets={previewAssets} playing={previewPlaying} internalWidth={540} />
                      : <div className="preview-empty">Import a catalog with available products to preview.</div>}
                  </div>
                  <div className="preview-toolbar">
                    <button type="button" className="icon-btn accent-ring" onClick={() => setPreviewPlaying(value => !value)} disabled={!previewProduct} aria-label={previewPlaying ? 'Pause preview' : 'Play preview'}>{previewPlaying ? <Pause size={17} /> : <Play size={17} fill="currentColor" />}</button>
                    <div className="preview-meta">
                      <strong>{previewProduct?.title || 'No product selected'}</strong>
                      <span>{PRESET_BY_ID[config.preset].name} template · {config.duration}s loop · {formatDimensions(config.format).label}</span>
                    </div>
                  </div>
                  {targets.length > 1 && (
                    <div className="preview-chips">
                      {targets.map(product => (
                        <button key={product.id} type="button" className={`product-chip ${product.id === previewProduct?.id ? 'active' : ''}`} onClick={() => setPreviewProductId(product.id)}>
                          <img src={proxiedImage(product.localImage || product.imageUrl)} alt="" /> {product.title}
                        </button>
                      ))}
                    </div>
                  )}
                  {previewProduct && previewAssets.imageFailed && (
                    <p className="inline-alert soft"><AlertTriangle size={15} /> The product image could not be loaded. The renderer will use a branded placeholder — check the image URL or retry.</p>
                  )}
                  {targets.length === 0 && <button type="button" className="btn accent" onClick={() => goStep(1)}>Select SKUs in catalog <ArrowRight size={15} /></button>}
                </div>
              </div>

              <div className="controls-column">
                <div className="control-group">
                  <div className="control-head"><h3><Wand2 size={16} /> Template</h3><span>5 studio-grade presets</span></div>
                  <div className="preset-grid">
                    {PRESETS.map(preset => (
                      <button key={preset.id} type="button" className={`preset-option ${config.preset === preset.id ? 'active' : ''}`} onClick={() => setConfig(current => applyPreset(preset.id as PresetId, current))}>
                        <span className="preset-swatch" style={{ background: preset.colors.background }}>
                          <i style={{ background: preset.colors.accent }} /><i style={{ background: preset.colors.ink }} /><i style={{ background: preset.colors.secondary }} />
                        </span>
                        <span className="preset-name">{preset.name}</span>
                        <span className="preset-tag">{preset.tagline}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="control-group">
                  <div className="control-head"><h3>Script &amp; offer</h3><span>Changes preview live</span></div>
                  <div className="field-grid">
                    <label className="field full"><span>Hook headline <em>(first scene)</em></span><input value={config.hook} onChange={event => setConfig(current => ({ ...current, hook: event.target.value.slice(0, 80) }))} placeholder="MEET YOUR NEW SIGNATURE" maxLength={80} /></label>
                    <label className="field"><span>Benefit line</span><input value={config.benefitLine} onChange={event => setConfig(current => ({ ...current, benefitLine: event.target.value.slice(0, 70) }))} placeholder="Free shipping over $50" maxLength={70} /></label>
                    <label className="field"><span>CTA text</span><input value={config.cta} onChange={event => setConfig(current => ({ ...current, cta: event.target.value.slice(0, 24) }))} placeholder="Shop now" maxLength={24} /></label>
                    <label className="field"><span>Offer badge</span>
                      <select value={config.badgeMode} onChange={event => setConfig(current => ({ ...current, badgeMode: event.target.value as BadgeMode }))}>
                        <option value="discount">Offer badge — SAVE % from compare-at</option>
                        <option value="new">New arrival</option>
                        <option value="best">Bestseller</option>
                        <option value="none">No badge</option>
                      </select>
                    </label>
                    <label className="field"><span>Brand name</span><input value={config.brandName} onChange={event => setConfig(current => ({ ...current, brandName: event.target.value.slice(0, 40) }))} placeholder="Your brand" maxLength={40} /></label>
                  </div>
                  {config.badgeMode === 'discount' && previewProduct && !discountPercent(previewProduct) && (
                    <p className="inline-hint">This SKU has no compare-at price, so the badge falls back to “NEW”. The discounted bundles in the demo catalog show real SAVE% badges.</p>
                  )}
                </div>

                <div className="control-group">
                  <div className="control-head"><h3>Brand look</h3><span>Colors &amp; logo</span></div>
                  <div className="color-row">
                    <label className="color-field"><span>Background</span><input type="color" value={config.background} onChange={event => setColor('background', event.target.value)} /><code>{config.background}</code></label>
                    <label className="color-field"><span>Text</span><input type="color" value={config.ink} onChange={event => setColor('ink', event.target.value)} /><code>{config.ink}</code></label>
                    <label className="color-field"><span>Accent</span><input type="color" value={config.accent} onChange={event => setColor('accent', event.target.value)} /><code>{config.accent}</code></label>
                  </div>
                  <div className="swatch-row">
                    <span>Accent presets</span>
                    {ACCENT_SWATCHES.map(color => <button key={color} type="button" className={`accent-swatch ${config.accent.toLowerCase() === color.toLowerCase() ? 'active' : ''}`} style={{ background: color }} onClick={() => setColor('accent', color)} aria-label={`Use accent ${color}`} />)}
                  </div>
                  <div className="logo-row">
                    {config.logoDataUrl
                      ? <><img src={config.logoDataUrl} alt="Brand logo preview" className="logo-preview" /><button type="button" className="btn tiny ghost" onClick={() => setConfig(current => ({ ...current, logoDataUrl: '' }))}><X size={14} /> Remove logo</button></>
                      : <label className="btn small ghost file-btn"><UploadCloud size={15} /> Upload logo (optional)<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void handleLogoFile(file); }} /></label>}
                    <span className="source-hint">Stored on this device only · PNG/JPG/WebP/SVG under 300 KB.</span>
                  </div>
                  {logoError && <p className="inline-alert soft"><AlertTriangle size={15} /> {logoError}</p>}
                </div>

                <div className="control-group">
                  <div className="control-head"><h3>Delivery</h3><span>Output &amp; sound</span></div>
                  <div className="delivery-row">
                    <div><span className="mini-label">Format</span>
                      <div className="segmented small">
                        {(['9:16', '4:5', '1:1'] as VideoFormat[]).map(format => <button key={format} type="button" className={config.format === format ? 'active' : ''} onClick={() => setConfig(current => ({ ...current, format }))}>{format === '9:16' ? '9:16 · Reels / Stories' : format === '4:5' ? '4:5 · Feed' : '1:1 · Square DPA'}</button>)}
                      </div>
                    </div>
                    <div><span className="mini-label">Duration</span>
                      <div className="segmented small">
                        {[6, 8, 10].map(duration => <button key={duration} type="button" className={config.duration === duration ? 'active' : ''} onClick={() => setConfig(current => ({ ...current, duration }))}>{duration}s</button>)}
                      </div>
                    </div>
                  </div>
                  <div className="toggle-row">
                    <label className="switch"><input type="checkbox" checked={config.showPrice} onChange={event => setConfig(current => ({ ...current, showPrice: event.target.checked }))} /><span />Show price</label>
                    <label className="switch"><input type="checkbox" checked={config.showCompareAt} onChange={event => setConfig(current => ({ ...current, showCompareAt: event.target.checked }))} /><span />Show compare-at</label>
                    <label className="switch"><input type="checkbox" checked={config.music} onChange={event => setConfig(current => ({ ...current, music: event.target.checked }))} /><span />Synth music bed</label>
                  </div>
                </div>

                <div className="render-cta">
                  <button type="button" className="btn accent large wide" onClick={() => void startRender()} disabled={busy || targets.length === 0}>
                    <Clapperboard size={19} /> Render {targets.length} reel{targets.length === 1 ? '' : 's'} in browser · ~{Math.ceil(Math.max(1, targets.length) / RENDER_CONCURRENCY) * config.duration}s
                  </button>
                  <span className="mini-note">Encoding runs offline on this device — keep this tab open until it finishes. Files save to this device automatically.</span>
                </div>
              </div>
            </div>
          </section>
        )}

        {step === 3 && (
          <RenderStage
            targets={targets} jobs={jobs} sessionRecords={sessionRecords} config={config} busy={busy} overallElapsed={overallElapsed}
            miniCanvases={miniCanvases} publishingIds={publishingIds} copiedId={copiedId}
            onCancel={cancelRenders} onReEdit={() => goStep(2)} onContinue={() => goStep(4)} onRenderAgain={() => void startRender()}
            onApprove={id => void setStatus(id, 'approved')} onReject={id => void setStatus(id, 'rejected')} onDelete={id => void handleDelete(id)}
            onPublish={record => void publishRecord(record)} onCopy={(id, url) => void handleCopy(id, url)}
          />
        )}

        {step === 4 && (
          <ExportStage
            records={renders} config={config} busy={busy} publishingIds={publishingIds} publishingAll={publishingAll} copiedId={copiedId}
            onPublish={record => void publishRecord(record)} onPublishAll={records => void publishAll(records)}
            onApprove={id => void setStatus(id, 'approved')} onReject={id => void setStatus(id, 'rejected')} onDelete={id => void handleDelete(id)}
            onCopy={(id, url) => void handleCopy(id, url)} onAudit={onAudit} onBackToRender={() => goStep(3)}
          />
        )}
        {!rendersLoaded && step >= 3 && <p className="loading-note"><Loader2 size={16} className="spin" /> Loading saved renders from this device…</p>}
      </main>
    </div>
  );
}
