import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight, BarChart3, Check, CheckCircle2, ChevronDown, Clapperboard, Download, Film,
  Layers, Link2, Menu, Pause, Play, ScanSearch, ShieldCheck, Sparkles, Upload, Wand2, X, Zap,
} from 'lucide-react';
import { DEMO_PRODUCTS, discountPercent, formatMoney, type Product } from '../lib/catalog';
import { applyPreset, PRESET_BY_ID, PRESETS, type PresetId, type TemplateConfig } from '../lib/templates';
import { DEFAULT_TEMPLATE } from '../lib/templates';
import { loadSavedTemplate, saveTemplate } from '../lib/persist';
import ReelPreview from './ReelPreview';
import { useTemplateAssets } from './useTemplateAssets';

type Props = { onOpenStudio: () => void; onOpenAutopilot: () => void; onAudit: () => void };

function makeConfig(preset: PresetId, overrides: Partial<TemplateConfig> = {}): TemplateConfig {
  return { ...applyPreset(preset, { ...DEFAULT_TEMPLATE, brandName: 'Beardbrand', logoDataUrl: '', duration: 8 }), ...overrides };
}

const HERO_LEFT = makeConfig('midnight');
const HERO_CENTER = makeConfig('volt', { hook: 'MEET YOUR NEW SIGNATURE', benefitLine: '4-step routine · save 15%', cta: 'Shop the bundle' });
const HERO_RIGHT = makeConfig('editorial');

const SHOWCASE = [
  { product: DEMO_PRODUCTS[0], config: HERO_CENTER, label: 'Offer-led DPA' },
  { product: DEMO_PRODUCTS[5], config: HERO_LEFT, label: 'Premium cologne' },
  { product: DEMO_PRODUCTS[4], config: HERO_RIGHT, label: 'Editorial product' },
];

const PROOF = ['No signup wall', 'Runs 100% in your browser', 'Real H.264 / AAC MP4', 'Free to start'];
const METRICS = [
  { value: '5', label: 'studio-grade templates' },
  { value: '<30s', label: 'from catalog to rendered MP4' },
  { value: '1080p', label: '9:16, 4:5 or 1:1 · 30fps · sound on' },
  { value: '0', label: 'files uploaded to start rendering' },
];
const PLATFORM_CARDS = [
  { icon: <Sparkles size={20} />, title: 'Dynamic Product Ads (DPA)', copy: 'Every SKU gets its own template-bound reel with title, price, compare-at and animated SAVE% badge pulled straight from your catalog.' },
  { icon: <Film size={20} />, title: 'Collection & CPV video', copy: 'Hook, hero and CTA scenes with kinetic type, motion graphics and a synthesized music bed — built for Reels, TikTok and Advantage+ placements.' },
  { icon: <ScanSearch size={20} />, title: 'Instant catalog audit', copy: 'Find video-ready SKUs, missing HTTPS image links, long titles and untapped offer opportunities in one pass before you render.' },
  { icon: <Download size={20} />, title: 'Meta-ready feed export', copy: 'Approve creatives, publish hosted MP4s and download a Commerce Manager CSV with video[0].url on every catalog row.' },
  { icon: <Link2 size={20} />, title: 'Public video hosting', copy: 'One click turns a browser-rendered MP4 into a stable public URL your media buyer can paste into Ads Manager today.' },
  { icon: <ShieldCheck size={20} />, title: 'Brand-safe by design', copy: 'Your catalog is parsed locally, colors and logo are yours to set, and nothing is posted anywhere until you approve it.' },
];
const STEPS = [
  { icon: <Upload size={20} />, n: '01', title: 'Bring your catalog', copy: 'Start with the pre-loaded live Beardbrand snapshot, paste a Shopify CSV, upload an export, or pull products from a public store URL.' },
  { icon: <Wand2 size={20} />, n: '02', title: 'Direct the creative', copy: 'Pick a template, write your hook and CTA, toggle the offer badge, add your logo, set your palette and choose 6, 8 or 10 seconds.' },
  { icon: <Clapperboard size={20} />, n: '03', title: 'Render in your browser', copy: 'The studio encodes real 1080p frames offline against the same engine as the preview — exact 30 fps, up to 12 SKUs per batch with 3 encoding in parallel, no render queue, no cold starts.' },
  { icon: <BarChart3 size={20} />, n: '04', title: 'Approve, host & launch', copy: 'Review each reel, approve or reject, download the MP4s, publish public links and export a Meta feed CSV with video[0].url attached.' },
];
const COMPARE = [
  { old: 'Brief an agency and wait 5–10 days for the first cut', ours: 'First rendered MP4 in under 30 seconds of opening the studio' },
  { old: 'Per-SKU versioning costs pile up for every catalog refresh', ours: 'Template binds to every SKU automatically — price, title and offer included' },
  { old: 'Static catalog tiles get skipped in busy feeds', ours: 'Motion-led hook → hero → CTA structure built for sound-on feeds' },
  { old: 'Handing MP4 files to media buyers via shared drives', ours: 'Hosted public URL per approved reel + exportable Meta feed CSV' },
  { old: 'Freelancers or extra tools needed just to resize and caption', ours: '9:16, 4:5 and 1:1 square DPAs, auto-fitted type, animated badges, composed in-browser' },
];
const FAQS = [
  { q: 'Is CatalogReels really free?', a: 'Yes. The instant studio renders videos locally in your browser at no cost, with no login and no credit card. Public video hosting is included on a fair-use basis (up to 360 renders and 9 MB per file per day), so you can launch creatives without paying for infrastructure.' },
  { q: 'Do I need a special computer or plugin?', a: 'A desktop Chrome or Edge browser is recommended. The studio encodes every frame offline in the browser with WebCodecs at an exact 30 fps H.264/AAC MP4 (no screen recording, no dropped frames), with a MediaRecorder WebM fallback for other browsers. Nothing needs to be installed. Keep the studio tab open while rendering.' },
  { q: 'Which catalogs can I import?', a: 'The studio opens with a real Shopify snapshot of 8 Beardbrand products with bundled images, so rendering works instantly. You can also paste Shopify product-export CSV rows, upload a CSV export, or import a public Shopify store URL / products.json. Any generic CSV with title, price and HTTPS image_url columns works too.' },
  { q: 'What exactly do I get from a render?', a: 'Each reel is a real video file: 1080×1920 (9:16), 1080×1350 (4:5) or 1080×1080 (1:1 square DPA) at 30fps, H.264/AAC MP4 where supported (WebM fallback), with three animated scenes, push transitions and an original synthesized music bed. You can preview it, approve or reject it, download it, and publish it to a public HTTPS URL.' },
  { q: 'Can I use these videos in Meta catalog ads?', a: 'Yes. Approve your reels, publish them to public URLs and export the Meta feed CSV. Each row includes id, title, price, availability, link, image_link and video[0].url. Meta requires public HTTPS URLs, so the export flags any SKU whose catalog image_link is not HTTPS.' },
  { q: 'What happens to my catalog data?', a: 'CSV files and product selections are parsed and stored locally on your device. External product images are routed through a safety-checked same-origin proxy so the canvas stays untainted. When you request a catalog audit, only the details you submit — plus your catalog snapshot if you choose to attach it — are sent to our lead server.' },
];

function BeforeAfterShowcase({ onOpenStudio }: { onOpenStudio: () => void }) {
  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<'after' | 'before'>('after');
  const [playing, setPlaying] = useState(true);
  const item = SHOWCASE[index];
  const assets = useTemplateAssets(item.product, item.config);
  const pct = discountPercent(item.product);
  const price = formatMoney(item.product.price, item.product.currency, { cents: !Number.isInteger(item.product.price) });

  return (
    <div className="showcase-grid">
      <div className="showcase-stage">
        <div className="stage-toolbar">
          <div className="segmented small">
            <button type="button" className={mode === 'before' ? 'active' : ''} onClick={() => setMode('before')}>Before · static tile</button>
            <button type="button" className={mode === 'after' ? 'active' : ''} onClick={() => setMode('after')}>After · CatalogReel</button>
          </div>
          <span className="stage-badge">{mode === 'after' ? `LIVE · ${item.config.duration}s · 9:16` : 'CATALOG FEED TILE'}</span>
        </div>
        <div className="showcase-phone">
          {mode === 'before' ? (
            <div className="static-tile" aria-label="Static catalog product tile">
              <div className="static-tile-image"><img src={item.product.localImage || item.product.imageUrl} alt={item.product.title} /></div>
              <div className="static-tile-body">
                <span className="static-tile-brand">{item.product.vendor}</span>
                <strong>{item.product.title}</strong>
                <div className="static-tile-price"><b>{price}</b>{pct && <em>Save {pct}%</em>}</div>
                <span className="static-tile-meta">1:1 image · no motion · no hook · no sound</span>
                <span className="static-tile-btn">Add to cart</span>
              </div>
            </div>
          ) : (
            <ReelPreview product={item.product} config={item.config} assets={assets} playing={playing} internalWidth={432} className="reel-canvas" />
          )}
        </div>
        <div className="stage-controls">
          <div className="product-chips">
            {SHOWCASE.map((entry, entryIndex) => (
              <button key={entry.product.id} type="button" className={`product-chip ${entryIndex === index ? 'active' : ''}`} onClick={() => setIndex(entryIndex)}>
                <img src={entry.product.localImage || entry.product.imageUrl} alt="" /> {entry.label}
              </button>
            ))}
          </div>
          {mode === 'after' && (
            <button type="button" className="icon-btn" onClick={() => setPlaying(value => !value)} aria-label={playing ? 'Pause preview' : 'Play preview'}>
              {playing ? <Pause size={18} /> : <Play size={18} />}
            </button>
          )}
        </div>
      </div>
      <div className="showcase-copy">
        <p className="eyebrow">DPAs THAT ACTUALLY WORK</p>
        <h2>Stop feeding the scroll <span className="serif accent">static tiles.</span></h2>
        <p className="lead-copy">The same catalog data — title, price, compare-at, image — becomes a three-act video ad. Hook in the first second, hero shot with an offer badge, then a clear call to action with your music bed.</p>
        <ul className="check-list">
          <li><Check size={18} /> Hook, hero and CTA scenes with real motion design, not a Ken Burns slideshow.</li>
          <li><Check size={18} /> SAVE% badge computed from your actual compare-at price.</li>
          <li><Check size={18} /> Auto-fitted headlines so long product names still look designed.</li>
          <li><Check size={18} /> Original synthesized soundtrack — no licensing headaches.</li>
        </ul>
        <div className="showcase-actions">
          <button type="button" className="btn accent" onClick={onOpenStudio}>Render your own SKUs <ArrowRight size={17} /></button>
          <span className="mini-note">Real Beardbrand catalog · rendered live on this page</span>
        </div>
      </div>
    </div>
  );
}

function TemplateShowcase({ onOpenStudio }: { onOpenStudio: () => void }) {
  return (
    <div className="template-grid">
      {PRESETS.map((preset, index) => {
        const sample = DEMO_PRODUCTS[index % DEMO_PRODUCTS.length];
        const config = makeConfig(preset.id, { brandName: 'Beardbrand', duration: 8 });
        return <TemplateCard key={preset.id} preset={preset} product={sample} config={config} onUse={() => {
          const current = loadSavedTemplate();
          saveTemplate({ ...applyPreset(preset.id, current), brandName: current.brandName || 'Beardbrand' });
          onOpenStudio();
        }} />;
      })}
    </div>
  );
}

function TemplateCard({ preset, product, config, onUse }: { preset: typeof PRESETS[number]; product: Product; config: TemplateConfig; onUse: () => void }) {
  const assets = useTemplateAssets(product, config);
  return (
    <article className="template-card">
      <div className="template-canvas-wrap">
        <ReelPreview product={product} config={config} assets={assets} playing={false} internalWidth={324} className="reel-canvas" />
      </div>
      <div className="template-info">
        <div>
          <h3>{preset.name}</h3>
          <p>{preset.tagline}</p>
        </div>
        <div className="swatches" aria-hidden="true">
          <span style={{ background: preset.colors.background }} /><span style={{ background: preset.colors.accent }} /><span style={{ background: preset.colors.ink }} />
        </div>
      </div>
      <button type="button" className="btn ghost small wide" onClick={onUse}>Use {preset.name} in studio <ArrowRight size={15} /></button>
    </article>
  );
}

function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <div className="faq-list">
      {FAQS.map((item, index) => (
        <div key={item.q} className={`faq-item ${open === index ? 'open' : ''}`}>
          <button type="button" className="faq-q" onClick={() => setOpen(open === index ? null : index)} aria-expanded={open === index}>
            <span>{item.q}</span><ChevronDown size={20} />
          </button>
          {open === index && <p className="faq-a">{item.a}</p>}
        </div>
      ))}
    </div>
  );
}

export default function Landing({ onOpenStudio, onOpenAutopilot, onAudit }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const heroLeft = HERO_LEFT; const heroCenter = HERO_CENTER; const heroRight = HERO_RIGHT;
  const assetsLeft = useTemplateAssets(DEMO_PRODUCTS[5], heroLeft);
  const assetsCenter = useTemplateAssets(DEMO_PRODUCTS[0], heroCenter);
  const assetsRight = useTemplateAssets(DEMO_PRODUCTS[4], heroRight);

  useEffect(() => {
    const close = () => setMenuOpen(false);
    window.addEventListener('hashchange', close);
    return () => window.removeEventListener('hashchange', close);
  }, []);

  const navLinks = useMemo(() => [
    { href: '#examples', label: 'Examples' }, { href: '#templates', label: 'Templates' }, { href: '#how', label: 'How it works' },
    { href: '#platform', label: 'Platform' }, { href: '#faq', label: 'FAQ' },
  ], []);

  return (
    <div className="landing">
      <header className="nav">
        <a className="brand" href="#/" aria-label="CatalogReels home">
          <span className="brand-mark"><Play size={15} fill="currentColor" /></span>
          <span className="brand-word">CATALOG<span>REELS</span></span>
        </a>
        <nav className={`nav-links ${menuOpen ? 'open' : ''}`} aria-label="Primary">
          {navLinks.map(link => <a key={link.href} href={link.href} onClick={() => setMenuOpen(false)}>{link.label}</a>)}
          <button type="button" className="btn ghost mobile-only" onClick={() => { setMenuOpen(false); onOpenStudio(); }}>Open studio</button>
          <button type="button" className="btn ghost mobile-only" onClick={() => { setMenuOpen(false); onOpenAutopilot(); }}>Autopilot workspace</button>
          <button type="button" className="btn accent mobile-only" onClick={() => { setMenuOpen(false); onAudit(); }}>Get Custom Catalog Audit</button>
        </nav>
        <div className="nav-actions">
          <button type="button" className="btn ghost hide-sm" onClick={onOpenAutopilot}>Autopilot workspace</button>
          <button type="button" className="btn ghost hide-sm" onClick={onOpenStudio}>Open studio</button>
          <button type="button" className="btn dark-green" onClick={onAudit}>Get Custom Catalog Audit</button>
          <button type="button" className="nav-toggle" onClick={() => setMenuOpen(value => !value)} aria-label="Toggle menu" aria-expanded={menuOpen}>
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="hero-glow" aria-hidden="true" />
          <div className="hero-copy">
            <span className="pill"><span className="live-dot" /> INSTANT STUDIO · NO LOGIN · FREE TO START</span>
            <h1>TURN PRODUCTS INTO<br /><em className="serif accent">thumb-stopping ads.</em></h1>
            <p className="hero-sub">CatalogReels is the zero-friction creative engine for performance teams. Import your catalog, direct a studio-grade template, and render real 1080p DPA &amp; Reels videos right in your browser — in under 30 seconds.</p>
            <div className="hero-actions">
              <button type="button" className="btn accent large" onClick={onOpenStudio}><Play size={17} fill="currentColor" /> Open the Instant Studio</button>
              <button type="button" className="btn outline large" onClick={onOpenAutopilot}>Run the 5-agent Autopilot <ArrowRight size={17} /></button>
              <button type="button" className="btn ghost large" onClick={onAudit}>Get Custom Catalog Audit</button>
            </div>
            <ul className="proof-row">
              {PROOF.map(item => <li key={item}><Check size={15} /> {item}</li>)}
            </ul>
          </div>
          <div className="hero-visual" aria-label="Live studio previews of real Beardbrand products">
            <div className="phone phone-a">
              <div className="phone-notch" />
              <ReelPreview product={DEMO_PRODUCTS[5]} config={heroLeft} assets={assetsLeft} playing internalWidth={360} className="reel-canvas" />
            </div>
            <div className="phone phone-b">
              <div className="phone-notch" />
              <ReelPreview product={DEMO_PRODUCTS[0]} config={heroCenter} assets={assetsCenter} playing internalWidth={420} className="reel-canvas" />
            </div>
            <div className="phone phone-c">
              <div className="phone-notch" />
              <ReelPreview product={DEMO_PRODUCTS[4]} config={heroRight} assets={assetsRight} playing internalWidth={360} className="reel-canvas" />
            </div>
            <div className="float-chip chip-top"><Clapperboard size={16} /> 1080×1920 · 30fps</div>
            <div className="float-chip chip-bottom"><Zap size={16} /> H.264 + AAC · rendered in-browser</div>
          </div>
        </section>

        <section className="metrics-strip" aria-label="Platform facts">
          {METRICS.map(item => <div key={item.label} className="metric"><strong>{item.value}</strong><span>{item.label}</span></div>)}
        </section>

        <section id="examples" className="section">
          <div className="section-head">
            <p className="eyebrow">CREATIVE EXAMPLES</p>
            <h2>See the difference <span className="serif accent">frame by frame.</span></h2>
            <p>Toggle between a standard catalog tile and the CatalogReel rendered from the same product data. No mockups, no stock footage — these canvases run the real renderer.</p>
          </div>
          <BeforeAfterShowcase onOpenStudio={onOpenStudio} />
        </section>

        <section id="templates" className="section alt">
          <div className="section-head split">
            <div>
              <p className="eyebrow">TEMPLATE LIBRARY</p>
              <h2>Five distinct directions.<br /><span className="serif accent">One catalog.</span></h2>
            </div>
            <p>Swap look and feel in one click without re-editing a single SKU. Every template shares the same offer logic, safe zones and animation polish — pick the one that fits the brand, then restyle colors, type and music.</p>
          </div>
          <TemplateShowcase onOpenStudio={onOpenStudio} />
        </section>

        <section id="how" className="section">
          <div className="section-head">
            <p className="eyebrow">HOW IT WORKS</p>
            <h2>From spreadsheet to <span className="serif accent">scroll-stopper</span> in four moves.</h2>
          </div>
          <div className="steps-grid">
            {STEPS.map(step => (
              <article key={step.n} className="step-card">
                <div className="step-top"><span className="step-icon">{step.icon}</span><span className="step-n">{step.n}</span></div>
                <h3>{step.title}</h3>
                <p>{step.copy}</p>
              </article>
            ))}
          </div>
          <div className="steps-cta">
            <button type="button" className="btn accent large" onClick={onOpenStudio}>Start rendering — it's free <ArrowRight size={17} /></button>
            <span className="mini-note">Real Beardbrand catalog pre-loaded · your own CSV or store URL works too</span>
          </div>
        </section>

        <section id="platform" className="section alt">
          <div className="section-head">
            <p className="eyebrow">THE PLATFORM</p>
            <h2>Built for the whole <span className="serif accent">creative loop.</span></h2>
            <p>Most tools stop at generating a clip. CatalogReels carries the work from raw catalog to approved, hosted, feed-ready creative.</p>
          </div>
          <div className="platform-grid">
            {PLATFORM_CARDS.map(card => (
              <article key={card.title} className="platform-card">
                <span className="card-icon">{card.icon}</span>
                <h3>{card.title}</h3>
                <p>{card.copy}</p>
              </article>
            ))}
          </div>
          <div className="compare-wrap">
            <div className="compare-head"><span className="compare-old">THE OLD WAY</span><span className="compare-new">CATALOGREELS</span></div>
            {COMPARE.map(row => (
              <div key={row.old} className="compare-row">
                <div className="compare-cell old"><X size={17} /> <span>{row.old}</span></div>
                <div className="compare-cell ours"><CheckCircle2 size={17} /> <span>{row.ours}</span></div>
              </div>
            ))}
          </div>
        </section>

        <section id="faq" className="section faq-section">
          <div className="section-head">
            <p className="eyebrow">FAQ</p>
            <h2>Questions, <span className="serif accent">answered.</span></h2>
          </div>
          <Faq />
        </section>

        <section className="final-cta">
          <div className="final-cta-inner">
            <p className="eyebrow">FREE INSTANT STUDIO · CUSTOM AUDIT ON REQUEST</p>
            <h2>Your next winning ad is already<br />sitting in your <span className="serif accent">catalog.</span></h2>
            <p>Render it yourself in under 30 seconds, or let us audit your catalog and send back a prioritized video plan.</p>
            <div className="hero-actions center">
              <button type="button" className="btn accent large" onClick={onOpenStudio}><Play size={17} fill="currentColor" /> Open the Instant Studio</button>
              <button type="button" className="btn outline light large" onClick={onAudit}>Get Custom Catalog Audit <ArrowRight size={17} /></button>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="footer-brand">
          <a className="brand" href="#/"><span className="brand-mark"><Play size={15} fill="currentColor" /></span><span className="brand-word">CATALOG<span>REELS</span></span></a>
          <p>Catalog-to-Reels creative performance platform. Built for teams who ship.</p>
        </div>
        <div className="footer-links">
          <a href="#examples">Creative examples</a><a href="#templates">Templates</a><a href="#how">How it works</a><a href="#faq">FAQ</a>
          <button type="button" className="link-btn" onClick={onOpenStudio}>Instant studio</button>
          <button type="button" className="link-btn" onClick={onAudit}>Get a catalog audit</button>
        </div>
        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} CatalogReels. Rendered locally, shipped globally.</span>
          <span>Demo catalog: live Beardbrand Shopify snapshot · images bundled for instant previews.</span>
        </div>
      </footer>
    </div>
  );
}
