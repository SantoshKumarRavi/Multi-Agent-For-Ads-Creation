import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, Loader2, MailCheck, X } from 'lucide-react';
import { buildCatalogAudit, catalogToCsv } from '../lib/catalog';
import { loadSavedCatalog, loadSavedSelected, loadSavedTemplate } from '../lib/persist';
import { submitLead } from '../lib/studio-api';

type Props = { onClose: () => void; onOpenStudio: () => void };
type Status = 'idle' | 'submitting' | 'done' | 'error';

const GOALS = [
  'Scale DPA / CPV video ads',
  'Refresh tired creative with video',
  'Turn my catalog into Reels & TikTok ads',
  'Add video to my Meta catalog feed',
  'Something else',
];

export default function AuditModal({ onClose, onOpenStudio }: Props) {
  const catalog = useMemo(() => loadSavedCatalog(), []);
  const selected = useMemo(() => {
    const saved = loadSavedSelected().filter(id => catalog.products.some(product => product.id === id));
    return saved.length ? saved : catalog.products.filter(product => product.available).slice(0, 3).map(product => product.id);
  }, [catalog]);
  const duration = useMemo(() => loadSavedTemplate().duration, []);
  const audit = useMemo(() => buildCatalogAudit(catalog, selected, duration), [catalog, selected, duration]);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [storeUrl, setStoreUrl] = useState(catalog.sourceUrl || (catalog.source === 'demo' ? 'https://www.beardbrand.com' : ''));
  const [goal, setGoal] = useState(GOALS[0]);
  const [message, setMessage] = useState('');
  const [attachCatalog, setAttachCatalog] = useState(true);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ reference: string; queued?: boolean } | null>(null);

  useEffect(() => { setStoreUrl(catalog.sourceUrl || (catalog.source === 'demo' ? 'https://www.beardbrand.com' : '')); }, [catalog]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (status === 'submitting') return;
    setError('');
    if (!name.trim()) { setError('Please add your name.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) { setError('Enter a valid work email so we can send the audit.'); return; }
    setStatus('submitting');
    try {
      const response = await submitLead({
        name: name.trim().slice(0, 100), email: email.trim().slice(0, 200), storeUrl: storeUrl.trim().slice(0, 500),
        goal, message: message.trim().slice(0, 2000), source: 'catalog-audit', skuCount: audit.skuCount,
        catalogCsv: attachCatalog ? catalogToCsv(catalog.products) : undefined,
        audit: { ...audit, catalogName: catalog.name, source: catalog.source, selectedIds: selected, durationSeconds: duration },
        studio: { template: loadSavedTemplate().preset, format: loadSavedTemplate().format, selectedCount: selected.length },
      });
      setResult(response); setStatus('done');
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Something went wrong. Please try again.');
      setStatus('error');
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Get a custom catalog audit" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="audit-modal">
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close audit form"><X size={20} /></button>
        {status === 'done' && result ? (
          <div className="audit-success">
            <span className="audit-success-icon"><MailCheck size={28} /></span>
            <p className="eyebrow">AUDIT REQUEST RECEIVED</p>
            <h2>You're in, {name.trim().split(' ')[0]}. Your audit reference is <span className="mono accent">{result.reference}</span>.</h2>
            {result.queued ? (
              <p className="muted-copy">Our lead server was unreachable from this network, so your request and audit report are safely queued on this device under reference <strong>{result.reference}</strong>. Press send again when you're back online, or open the studio — nothing blocks you from rendering right now.</p>
            ) : (
              <p className="muted-copy">We've attached your instant audit report ({audit.skuCount} SKUs, {audit.discountedCount} with offers, ~{audit.estimatedRenderSeconds}s estimated batch render) to the request for <strong>{email.trim()}</strong>. We review every catalog personally and reply with the prioritized creative plan.</p>
            )}
            <div className="audit-result-grid">
              <div className="audit-stat"><strong>{audit.skuCount}</strong><span>SKUs analyzed</span></div>
              <div className="audit-stat"><strong>{audit.availableCount}</strong><span>ready to render</span></div>
              <div className="audit-stat"><strong>{audit.discountedCount}</strong><span>with offers</span></div>
              <div className="audit-stat"><strong>~{audit.estimatedRenderSeconds}s</strong><span>est. batch render</span></div>
            </div>
            <div className="audit-success-actions">
              <button type="button" className="btn accent" onClick={onOpenStudio}>Render these SKUs now <ArrowRight size={17} /></button>
              <button type="button" className="btn ghost" onClick={onClose}>Back to page</button>
            </div>
          </div>
        ) : (
          <div className="audit-grid">
            <form className="audit-form" onSubmit={handleSubmit} noValidate>
              <p className="eyebrow">FREE · INSTANT REPORT · NO CALL REQUIRED</p>
              <h2>Get your custom <span className="serif accent">catalog audit</span></h2>
              <p className="muted-copy">We analyze your live catalog for video-ready SKUs, offer opportunities and creative gaps — then send back a prioritized plan for DPA, Reels and TikTok ads.</p>
              <div className="field-row">
                <label className="field">
                  <span>Name *</span>
                  <input value={name} onChange={event => setName(event.target.value)} placeholder="Alex Rivera" autoComplete="name" maxLength={100} />
                </label>
                <label className="field">
                  <span>Work email *</span>
                  <input value={email} onChange={event => setEmail(event.target.value)} placeholder="alex@brand.com" type="email" autoComplete="email" maxLength={200} />
                </label>
              </div>
              <div className="field-row">
                <label className="field">
                  <span>Store URL</span>
                  <input value={storeUrl} onChange={event => setStoreUrl(event.target.value)} placeholder="https://your-store.com" maxLength={500} />
                </label>
                <label className="field">
                  <span>Primary goal</span>
                  <select value={goal} onChange={event => setGoal(event.target.value)}>
                    {GOALS.map(option => <option key={option} value={option}>{option}</option>)}
                  </select>
                </label>
              </div>
              <label className="field">
                <span>Anything specific we should look at? <em>(optional)</em></span>
                <textarea value={message} onChange={event => setMessage(event.target.value)} rows={3} maxLength={2000} placeholder="e.g. We have 240 SKUs, mostly bundles, running Advantage+ on Meta." />
              </label>
              <label className="check-row">
                <input type="checkbox" checked={attachCatalog} onChange={event => setAttachCatalog(event.target.checked)} />
                <span>Attach my current studio catalog snapshot (<strong>{catalog.name}</strong> · {catalog.products.length} SKUs)</span>
              </label>
              {error && <p className="form-error" role="alert"><AlertTriangle size={16} /> {error}</p>}
              <button type="submit" className="btn accent wide" disabled={status === 'submitting'}>
                {status === 'submitting' ? <><Loader2 size={18} className="spin" /> Building your audit…</> : <>Send me my catalog audit <ArrowRight size={18} /></>}
              </button>
              <p className="fineprint">Real audit computed in your browser from the loaded catalog. No spam, no sales sequence — just the report and next steps.</p>
            </form>

            <aside className="audit-preview" aria-label="Instant audit preview">
              <div className="audit-preview-head">
                <span className="live-dot" /> INSTANT AUDIT PREVIEW
              </div>
              <p className="audit-preview-source">{catalog.name}</p>
              <div className="audit-result-grid">
                <div className="audit-stat"><strong>{audit.skuCount}</strong><span>SKUs</span></div>
                <div className="audit-stat"><strong>{audit.availableCount}</strong><span>available</span></div>
                <div className="audit-stat"><strong>{audit.discountedCount}</strong><span>on offer{audit.avgDiscount ? ` · avg ${audit.avgDiscount}%` : ''}</span></div>
                <div className="audit-stat"><strong>~{audit.estimatedRenderSeconds}s</strong><span>for {audit.selectedCount} reels</span></div>
              </div>
              <ul className="audit-findings">
                {audit.findings.map(finding => (
                  <li key={finding.title} className={`tone-${finding.tone}`}>
                    {finding.tone === 'warn' ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />}
                    <div><strong>{finding.title}</strong><span>{finding.detail}</span></div>
                  </li>
                ))}
              </ul>
              <p className="fineprint">Preview updates from your loaded catalog. Full findings and the creative plan are attached to your request.</p>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
