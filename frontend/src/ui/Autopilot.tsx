import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, ArrowRight, Bot, Check, CheckCircle2, ChevronDown, ChevronUp, Clapperboard, Download, FileUp, Film,
  Gauge, Layers, Loader2, LogOut, Play, RefreshCw, ShieldCheck, Sparkles, Store, ThumbsDown, ThumbsUp, UploadCloud, X,
} from 'lucide-react';
import { api, ApiError, post } from '../api';
import { DecisionDetails, QuotaPanel } from '../DecisionDetails';
import '../autopilot.css';

type Props = { onHome: () => void; onAudit: () => void };
type Tab = 'overview' | 'review' | 'agents' | 'quota' | 'catalog';

type Dashboard = {
  catalogs: any[]; batches: any[]; reels: any[]; shots: any[]; jobs: any[]; logs: any[];
  budgets: any[]; providerQuotas: any[]; readiness: { missing: string[]; videoMissing: string[]; canRender: boolean; canGenerateVideo: boolean; canRegister: boolean };
};

const TABS: { id: Tab; label: string; icon: typeof Activity }[] = [
  { id: 'overview', label: 'Live batches', icon: Activity },
  { id: 'review', label: 'Review queue', icon: Film },
  { id: 'agents', label: 'AI call log', icon: Bot },
  { id: 'quota', label: 'Budget & quota', icon: Gauge },
  { id: 'catalog', label: 'Catalog', icon: Store },
];

const REEL_STATES: Record<string, string> = {
  queued: 'Queued', directing: 'Director writing storyboard', making: 'Making shots', waiting_provider: 'Waiting on video provider',
  complete: 'Complete', needs_person: 'Needs a person', failed: 'Failed',
};

function money(value: unknown): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n === 0 ? '$0' : `$${n.toFixed(4)}`;
}
function ms(value: unknown): string {
  const n = Number(value);
  return Number.isFinite(n) ? `${Math.round(n)} ms` : '—';
}
function when(value: unknown): string {
  if (!value) return '—';
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
function priceLabel(reel: any): string {
  const n = Number(reel.price);
  return Number.isFinite(n) ? `${reel.currency || 'USD'} ${n.toFixed(2)}` : '';
}

export default function Autopilot({ onHome, onAudit }: Props) {
  const [me, setMe] = useState<any>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [data, setData] = useState<Dashboard | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [brand, setBrand] = useState('');
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [catalogId, setCatalogId] = useState('');
  const [comments, setComments] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [rejectNotes, setRejectNotes] = useState<Record<string, string>>({});
  const [tick, setTick] = useState(0);
  const [csvText, setCsvText] = useState('');
  const [csvName, setCsvName] = useState('');
  const submissionKey = useRef<{ catalogId: string; key: string } | null>(null);
  const [lastBatchId, setLastBatchId] = useState('');

  const refresh = useCallback(async (forceQuota = false) => {
    try {
      const value = await api<Dashboard>(`/dashboard${forceQuota ? '?refreshQuota=1' : ''}`);
      setData(value);
      setCatalogId(current => current && value.catalogs.some(item => item.id === current) ? current : (value.catalogs[0]?.id || ''));
      setTick(n => n + 1);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) { setMe(null); setData(null); }
      else setError(cause instanceof Error ? cause.message : 'Could not load the dashboard.');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const identity = await api('/me');
        if (cancelled) return;
        setMe(identity);
        await refresh();
      } catch { if (!cancelled) setMe(null); }
      finally { if (!cancelled) setCheckingSession(false); }
    })();
    return () => { cancelled = true; };
  }, [refresh]);

  const activeWork = Boolean(data && (data.batches.some(batch => ['queued', 'running'].includes(batch.status)) || data.jobs.some(job => ['queued', 'running'].includes(job.status))));
  useEffect(() => {
    if (!me) return;
    const timer = window.setInterval(() => { void refresh(); }, activeWork ? 3000 : 8000);
    return () => clearInterval(timer);
  }, [me, activeWork, refresh]);

  const action = useCallback(async (fn: () => Promise<unknown>, successMessage = '') => {
    setError(''); setBusy(true);
    try { await fn(); if (successMessage) setNotice(successMessage); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Something went wrong.'); }
    finally { setBusy(false); }
  }, [refresh]);

  async function submitAuth(event: React.FormEvent) {
    event.preventDefault();
    setError(''); setBusy(true);
    try {
      if (authMode === 'register') await post('/register', { username, password, brand: brand || username });
      else await post('/login', { username, password });
      setPassword('');
      const identity = await api('/me');
      setMe(identity);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Sign-in failed.'); }
    finally { setBusy(false); }
  }

  async function signOut() {
    try { await post('/logout'); } catch { /* ignore */ }
    setMe(null); setData(null); setTab('overview');
  }

  const readiness = data?.readiness;
  const selectedCatalog = data?.catalogs.find(item => item.id === catalogId);
  const batchList = data?.batches || [];
  const latestBatch = batchList.find(batch => batch.id === lastBatchId) || batchList[0];

  const reelsFor = useCallback((batchId?: string) => (data?.reels || []).filter(reel => !batchId || reel.batch_id === batchId), [data]);
  const shotsFor = useCallback((reelId: string) => (data?.shots || []).filter(shot => shot.reel_id === reelId), [data]);
  const completedReels = useMemo(() => (data?.reels || []).filter(reel => reel.status === 'complete' && reel.asset_id), [data]);
  const pendingReview = completedReels.filter(reel => reel.review_status === 'pending');
  const totalCost = useMemo(() => (data?.logs || []).reduce((sum, log) => sum + (Number(log.cost_usd) || 0), 0), [data]);

  function runBatch() {
    if (!catalogId || busy) return;
    if (!submissionKey.current || submissionKey.current.catalogId !== catalogId) {
      submissionKey.current = { catalogId, key: crypto.randomUUID() };
    }
    const key = submissionKey.current.key;
    const videoModel = readiness?.canGenerateVideo ? 'huggingface' : 'photo';
    void action(async () => {
      const batch = await post('/batches', { catalogId, idempotencyKey: key, videoModel });
      submissionKey.current = { catalogId, key: crypto.randomUUID() };
      setLastBatchId(batch.id);
      setTab('overview');
      setNotice(`Batch ${String(batch.id).slice(0, 8)} submitted — Planner is selecting the top 5 SKUs.`);
    });
  }

  function importCsv() {
    if (!csvText.trim()) { setError('Paste or choose a CSV catalog first.'); return; }
    void action(async () => {
      const imported = await post('/catalog/csv', { name: csvName.trim() || `CSV import ${new Date().toLocaleDateString()}`, csv: csvText });
      setCatalogId(imported.id);
      setCsvText(''); setCsvName('');
      setTab('overview');
      setNotice(`Imported ${imported.name} — ready for the Planner.`);
    });
  }

  async function readCsvFile(file: File | null | undefined) {
    if (!file) return;
    setCsvName(file.name.replace(/\.csv$/i, ''));
    setCsvText(await file.text());
  }

  function review(reelId: string, act: 'approved' | 'rejected') {
    const comment = (rejectNotes[reelId] || '').trim();
    if (act === 'rejected' && !comment) { setError('Add a short rejection reason before rejecting.'); return; }
    void action(async () => {
      await post(`/reels/${reelId}/review`, { action: act, comment });
      if (act === 'rejected') setRejectNotes(current => ({ ...current, [reelId]: '' }));
    }, act === 'approved' ? 'Reel approved.' : 'Reel rejected with feedback.');
  }

  function toggleExpanded(id: string) { setExpanded(current => ({ ...current, [id]: !current[id] })); }

  if (checkingSession) {
    return <div className="ap-auth"><div className="ap-auth-card"><Loader2 className="spin" size={22} /> <span>Checking workspace session…</span></div></div>;
  }

  if (!me) {
    return (
      <div className="ap-auth">
        <div className="ap-auth-card">
          <button type="button" className="ap-brand" onClick={onHome}><span className="ap-logo"><Play size={14} fill="currentColor" /></span> CATALOG<span>REELS</span></button>
          <p className="eyebrow">AUTOPILOT WORKSPACE</p>
          <h1>Five agents. <span className="serif accent">One review queue.</span></h1>
          <p className="ap-auth-copy">Sign in to your brand workspace. The Planner picks 5 SKUs, the Director writes 3-shot storyboards, the Budget agent spends scarce image-to-video credits, the Maker assembles reels and the Critic checks every clip against the real product photo.</p>
          {error && <p className="ap-alert"><X size={15} /> {error}</p>}
          <form className="ap-form" onSubmit={submitAuth}>
            <label>Username<input value={username} onChange={event => setUsername(event.target.value)} autoComplete="username" placeholder="brand username" required /></label>
            <label>Password<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} placeholder="••••••••" required /></label>
            {authMode === 'register' && <label>Brand name<input value={brand} onChange={event => setBrand(event.target.value)} placeholder="Your brand" /></label>}
            <button type="submit" className="ap-btn accent wide" disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : <ArrowRight size={16} />} {authMode === 'login' ? 'Sign in to workspace' : 'Create brand workspace'}</button>
          </form>
          {readiness?.canRegister && (
            <button type="button" className="ap-link" onClick={() => { setAuthMode(authMode === 'login' ? 'register' : 'login'); setError(''); }}>
              {authMode === 'login' ? 'Need a separate brand workspace? Register' : 'Already have a workspace? Sign in'}
            </button>
          )}
          <div className="ap-auth-foot">
            <button type="button" className="ap-link" onClick={onHome}>← Back to site</button>
            <button type="button" className="ap-link" onClick={onAudit}>Get a custom catalog audit</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="ap-app">
      <header className="ap-topbar">
        <div className="ap-top-left">
          <button type="button" className="ap-brand" onClick={onHome}><span className="ap-logo"><Play size={14} fill="currentColor" /></span> CATALOG<span>REELS</span></button>
          <span className="ap-divider" />
          <span className="ap-workspace">Autopilot workspace</span>
          <span className="ap-pill"><span className="ap-dot" /> {activeWork ? 'Agents working' : 'Live'}</span>
        </div>
        <div className="ap-top-right">
          <span className="ap-tenant"><ShieldCheck size={14} /> {me.name || me.tenant_id?.slice(0, 8)}</span>
          <button type="button" className="ap-btn small ghost" onClick={() => void refresh(true)}><RefreshCw size={14} /> Refresh</button>
          <button type="button" className="ap-btn small ghost" onClick={onAudit}><Sparkles size={14} /> Audit</button>
          <button type="button" className="ap-btn small outline" onClick={() => void signOut()}><LogOut size={14} /> Sign out</button>
        </div>
      </header>

      <nav className="ap-tabs" aria-label="Workspace sections">
        {TABS.map(item => {
          const Icon = item.icon;
          const badge = item.id === 'review' ? pendingReview.length : item.id === 'overview' ? batchList.filter(batch => ['queued', 'running'].includes(batch.status)).length : 0;
          return (
            <button key={item.id} type="button" className={`ap-tab ${tab === item.id ? 'active' : ''}`} onClick={() => setTab(item.id)}>
              <Icon size={15} /> {item.label}{badge > 0 && <span className="ap-tab-badge">{badge}</span>}
            </button>
          );
        })}
      </nav>

      <main className="ap-main">
        {error && <p className="ap-alert"><X size={15} /> {error}</p>}
        {notice && <p className="ap-ok"><CheckCircle2 size={15} /> {notice} <button type="button" className="ap-link" onClick={() => setNotice('')}>dismiss</button></p>}
        {readiness && !readiness.canRender && (
          <p className="ap-alert soft"><Sparkles size={15} /> Live provider calls are disabled on this server ({readiness.missing.join(', ')}). Catalog import, plans and dashboards still work; batches need the operator to enable live calls.</p>
        )}

        {tab === 'overview' && (
          <>
            <section className="ap-hero">
              <div>
                <p className="eyebrow">AUTOPILOT · 5-AGENT CREATIVE PIPELINE</p>
                <h1>From catalog to <span className="serif accent">review-ready reels.</span></h1>
                <p>Import mock.shop or a CSV, then let the Planner pick five SKUs. Director, Budget, Maker and Critic run per reel. Progress and quotas persist across refreshes because every state lives in the workspace database.</p>
              </div>
              <div className="ap-readiness">
                <div className={readiness?.canGenerateVideo ? 'ok' : 'off'}><strong>{readiness?.canGenerateVideo ? 'Ready' : 'Photo only'}</strong><span>Image-to-video provider</span></div>
                <div className={readiness?.canRender ? 'ok' : 'off'}><strong>{readiness?.canRender ? 'Ready' : 'Disabled'}</strong><span>Agents (text + vision)</span></div>
                <div className="ok"><strong>{me.localMode ? 'Local' : 'Postgres'}</strong><span>Persistent state</span></div>
              </div>
            </section>

            <section className="ap-launch">
              <div className="ap-launch-row">
                <div className="ap-field grow">
                  <span className="ap-label">Catalog</span>
                  <select value={catalogId} onChange={event => setCatalogId(event.target.value)} aria-label="Active catalog">
                    {data?.catalogs.length === 0 && <option value="">No catalogs yet — import mock.shop in the Catalog tab</option>}
                    {data?.catalogs.map(catalog => <option key={catalog.id} value={catalog.id}>{catalog.name} · {catalog.product_count} products</option>)}
                  </select>
                </div>
                <button type="button" className="ap-btn accent large" onClick={runBatch} disabled={busy || !catalogId || !readiness?.canRender} title={!readiness?.canRender ? 'Enable live provider calls on the API server to run batches' : undefined}>
                  {busy ? <Loader2 size={17} className="spin" /> : <Clapperboard size={17} />} Run Autopilot batch · Planner picks top 5
                </button>
              </div>
              <p className="ap-hint">One submission key per batch: double-clicks or retries reuse the same batch and never create duplicate jobs or AI calls. Up to three reels render in parallel; a five-reel batch takes several minutes with live image-to-video generation.{!readiness?.canRender ? ' Batches are disabled on this server until live provider calls are enabled — catalog import and planning previews still work.' : ''}</p>
            </section>

            {latestBatch && (
              <section className="ap-batch">
                <div className="ap-batch-head">
                  <div>
                    <p className="eyebrow">CURRENT BATCH</p>
                    <h2>{latestBatch.status === 'complete' ? 'Batch complete' : latestBatch.status === 'failed' ? 'Batch needs attention' : 'Batch running'} · {latestBatch.finished_reels ?? 0}/5 reels · {latestBatch.genuine_video_reels ?? 0} real I2V</h2>
                    <p className="ap-hint">Batch {String(latestBatch.id).slice(0, 8)} · created {when(latestBatch.created_at)}{latestBatch.error ? ` · ${latestBatch.error}` : ''}</p>
                  </div>
                  {latestBatch.assignment_complete && <span className="ap-complete"><CheckCircle2 size={16} /> 5 reels with ≥2 real I2V clips</span>}
                </div>
                <div className="ap-reel-grid">
                  {reelsFor(latestBatch.id).map(reel => {
                    const shots = shotsFor(reel.id);
                    const done = shots.filter(shot => shot.status === 'complete').length;
                    const pct = reel.status === 'complete' ? 100 : Math.round((done / 3) * 100);
                    const job = data?.jobs.find(item => item.reel_id === reel.id);
                    return (
                      <article key={reel.id} className={`ap-reel-card state-${reel.status}`}>
                        <div className="ap-reel-media">
                          {reel.status === 'complete' && reel.asset_id
                            ? <video controls playsInline preload="metadata" poster={reel.image_url} src={`/api/assets/${reel.asset_id}`} />
                            : <><img src={reel.image_url} alt="" referrerPolicy="no-referrer" loading="lazy" /><span className="ap-reel-state"><Loader2 size={14} className="spin" /> {REEL_STATES[reel.status] || reel.status}</span></>}
                        </div>
                        <div className="ap-reel-body">
                          <span className="ap-reel-rank">REEL {String(reel.rank).padStart(2, '0')} · {priceLabel(reel)}</span>
                          <strong>{reel.title}</strong>
                          <p className="ap-reel-reason">{reel.selection?.reason || 'Selected by the workspace'}</p>
                          <div className="ap-progress"><span style={{ width: `${pct}%` }} /></div>
                          <div className="ap-reel-meta">
                            <span>{done}/3 shots{job?.error ? ` · ${String(job.error).slice(0, 80)}` : ''}</span>
                            <span>{reel.review_status !== 'pending' && reel.status === 'complete' ? reel.review_status : `${pct}%`}</span>
                          </div>
                          {reel.status === 'complete' && reel.asset_id && (
                            <div className="ap-reel-actions">
                              <a className="ap-btn small accent" href={`/api/assets/${reel.asset_id}`} download={`catalog-reel-${reel.rank}.mp4`}><Download size={14} /> MP4</a>
                              {reel.review_status !== 'approved' && <button type="button" className="ap-btn small outline" disabled={busy} onClick={() => review(reel.id, 'approved')}><ThumbsUp size={14} /> Approve</button>}
                              {reel.review_status !== 'rejected' && <button type="button" className="ap-btn small ghost" disabled={busy} onClick={() => review(reel.id, 'rejected')}><ThumbsDown size={14} /> Reject</button>}
                            </div>
                          )}
                          <button type="button" className="ap-link" onClick={() => toggleExpanded(reel.id)}>
                            {expanded[reel.id] ? <ChevronUp size={14} /> : <ChevronDown size={14} />} {expanded[reel.id] ? 'Hide' : 'Plan, budget, critic & shot redo'}
                          </button>
                        </div>
                        {expanded[reel.id] && (
                          <div className="ap-reel-details">
                            <DecisionDetails reelId={reel.id} reelStatus={reel.status} comments={comments} setComments={setComments} action={fn => action(fn)} busy={busy} refreshToken={`${tick}:${reel.status}:${shots.map(shot => `${shot.id}:${shot.version}:${shot.status}`).join(',')}`} />
                          </div>
                        )}
                      </article>
                    );
                  })}
                  {reelsFor(latestBatch.id).length === 0 && <p className="ap-hint">The Planner is picking five SKUs from the catalog. Reels will appear here in a moment…</p>}
                </div>
              </section>
            )}

            {!latestBatch && data && data.catalogs.length > 0 && (
              <section className="ap-empty">
                <Bot size={26} />
                <h3>No batches yet</h3>
                <p>Pick a catalog above and run the Autopilot batch. The Planner will choose five products with a one-line reason for each.</p>
              </section>
            )}
          </>
        )}

        {tab === 'review' && (
          <section>
            <div className="ap-section-head">
              <div><p className="eyebrow">REVIEW QUEUE</p><h2>Approve, reject, or redo a single shot.</h2><p>Every finished reel plays from its hosted MP4. Commenting on one shot sends only that shot back through the Director, Maker and Critic — finished sibling shots are reused.</p></div>
              <span className="ap-count">{pendingReview.length} awaiting review · {completedReels.length} finished</span>
            </div>
            {completedReels.length === 0 && <div className="ap-empty"><Film size={26} /><h3>No finished reels yet</h3><p>Run a batch from the Live batches tab and finished reels land here automatically.</p></div>}
            <div className="ap-queue">
              {completedReels.map(reel => (
                <article key={reel.id} className={`ap-queue-card review-${reel.review_status}`}>
                  <div className="ap-queue-video">
                    <video controls playsInline preload="metadata" poster={reel.image_url} src={`/api/assets/${reel.asset_id}`} />
                  </div>
                  <div className="ap-queue-body">
                    <div className="ap-queue-head">
                      <div><span className="ap-reel-rank">REEL {String(reel.rank).padStart(2, '0')} · {priceLabel(reel)}</span><h3>{reel.title}</h3></div>
                      <span className={`ap-status ${reel.review_status}`}>{reel.review_status === 'approved' ? <><Check size={13} /> Approved</> : reel.review_status === 'rejected' ? <><X size={13} /> Rejected</> : 'Pending review'}</span>
                    </div>
                    <div className="ap-reel-actions">
                      <a className="ap-btn small accent" href={`/api/assets/${reel.asset_id}`} download={`catalog-reel-${reel.rank}.mp4`}><Download size={14} /> Download MP4</a>
                      <button type="button" className={`ap-btn small ${reel.review_status === 'approved' ? 'accent' : 'outline'}`} disabled={busy} onClick={() => review(reel.id, 'approved')}><ThumbsUp size={14} /> {reel.review_status === 'approved' ? 'Approved' : 'Approve'}</button>
                      <button type="button" className="ap-btn small ghost" disabled={busy} onClick={() => review(reel.id, 'rejected')}><ThumbsDown size={14} /> Reject</button>
                    </div>
                    <div className="ap-reject-row">
                      <input value={rejectNotes[reel.id] || ''} onChange={event => setRejectNotes(current => ({ ...current, [reel.id]: event.target.value }))} placeholder="Optional approval note, or required rejection reason" aria-label={`Review note for ${reel.title}`} />
                    </div>
                    <button type="button" className="ap-link" onClick={() => toggleExpanded(`review-${reel.id}`)}>
                      {expanded[`review-${reel.id}`] ? <ChevronUp size={14} /> : <ChevronDown size={14} />} {expanded[`review-${reel.id}`] ? 'Hide' : 'Open shots, critic verdicts and single-shot redo'}
                    </button>
                    {expanded[`review-${reel.id}`] && (
                      <div className="ap-reel-details inline">
                        <DecisionDetails reelId={reel.id} reelStatus={reel.status} comments={comments} setComments={setComments} action={fn => action(fn)} busy={busy} refreshToken={`${tick}:${reel.review_status}:${reel.status}`} />
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {tab === 'agents' && (
          <section>
            <div className="ap-section-head">
              <div><p className="eyebrow">AI CALL LOG</p><h2>Every model call, unit, latency and cost.</h2><p>Each Planner, Director, Budget, Critic, image-to-video, narration and transcription call is logged with its model, units, duration and cost. Free-tier calls record $0.</p></div>
              <span className="ap-count">{data?.logs.length || 0} calls · total {money(totalCost)}</span>
            </div>
            <div className="ap-table-wrap">
              <table className="ap-table">
                <thead><tr><th>Time</th><th>Agent / operation</th><th>Provider · model</th><th>Status</th><th>Attempt</th><th>Units in</th><th>Units out</th><th>Latency</th><th>Cost</th></tr></thead>
                <tbody>
                  {(data?.logs || []).map((log, index) => (
                    <tr key={`${log.trace_id || index}-${index}`}>
                      <td className="mono">{when(log.created_at)}</td>
                      <td><strong>{String(log.operation || '').replaceAll('_', ' ')}</strong>{log.graph_node && <small>{log.graph_node}</small>}</td>
                      <td>{log.provider} · <span className="mono">{log.model}</span></td>
                      <td><span className={`ap-log-status ${String(log.status)}`}>{log.status}</span>{log.error && <small title={String(log.error)}>{String(log.error).slice(0, 70)}</small>}</td>
                      <td>{log.attempt ?? '—'}</td>
                      <td>{log.input_units ?? '—'}</td>
                      <td>{log.output_units ?? '—'}</td>
                      <td>{ms(log.duration_ms)}</td>
                      <td>{money(log.cost_usd)}{log.cost_source && <small>{String(log.cost_source).replaceAll('_', ' ')}</small>}</td>
                    </tr>
                  ))}
                  {(!data?.logs || data.logs.length === 0) && <tr><td colSpan={9} className="ap-empty-cell">No AI calls recorded yet. Run a batch to see Planner, Director, Budget, Maker and Critic calls here.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tab === 'quota' && data && (
          <div className="ap-quota-wrap">
            <QuotaPanel budgets={data.budgets} quotas={data.providerQuotas} refresh={() => void refresh(true)} canManageBudget={Boolean(me.canManageBudget)} saveLimits={(scope, seconds, credits) => action(() => post('/budget/limits', { scope, seconds, credits }), 'Budget limits updated.')} />
            <div className="ap-quota-cards">
              {data.budgets.map(budget => (
                <div key={budget.id} className="ap-quota-card">
                  <span className="ap-label">{budget.scope === 'brand' ? 'Brand cap' : 'Shared provider cap'}</span>
                  <strong>{Number(budget.remaining_seconds).toFixed(0)}s <small>of {Number(budget.seconds_limit).toFixed(0)}s left</small></strong>
                  <span>{Number(budget.remaining_credits).toFixed(0)} of {Number(budget.credits_limit).toFixed(0)} credits left · {Number(budget.seconds_used).toFixed(0)}s used · {Number(budget.seconds_reserved).toFixed(0)}s reserved</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'catalog' && (
          <section>
            <div className="ap-section-head">
              <div><p className="eyebrow">CATALOG</p><h2>Import mock.shop or your own CSV.</h2><p>mock.shop is Shopify's public demo storefront — real products, prices, photos and tags with no API key. CSV accepts Shopify exports or any rows with title, price and HTTPS image URL.</p></div>
            </div>
            <div className="ap-catalog-grid">
              <div className="ap-panel">
                <h3><Sparkles size={17} /> Shopify mock.shop</h3>
                <p>Pulls the live mock.shop GraphQL storefront on the server and normalizes it into the same product model as CSV imports.</p>
                <button type="button" className="ap-btn accent" disabled={busy} onClick={() => void action(async () => { const imported = await post('/catalog/mock-shop', {}); setCatalogId(imported.id); setTab('overview'); setNotice(`Imported ${imported.name}.`); })}>
                  {busy ? <Loader2 size={15} className="spin" /> : <Layers size={15} />} Import live mock.shop catalog
                </button>
              </div>
              <div className="ap-panel">
                <h3><FileUp size={17} /> CSV import</h3>
                <label className="ap-file"><UploadCloud size={16} /><span>{csvName || 'Choose a .csv file'}</span><input type="file" accept=".csv,text/csv,text/plain" onChange={event => { void readCsvFile(event.target.files?.[0]); event.target.value = ''; }} /></label>
                <textarea value={csvText} onChange={event => setCsvText(event.target.value)} rows={6} placeholder="Handle,Title,Variant Price,Variant Compare At Price,Image Src,Tags&#10;...or paste generic title,price,image_url rows" aria-label="Catalog CSV" spellCheck={false} />
                <button type="button" className="ap-btn accent" disabled={busy || !csvText.trim()} onClick={importCsv}>{busy ? <Loader2 size={15} className="spin" /> : <FileUp size={15} />} Import CSV catalog</button>
              </div>
            </div>
            <div className="ap-catalog-list">
              {(data?.catalogs || []).map(catalog => (
                <button type="button" key={catalog.id} className={`ap-catalog-row ${catalog.id === catalogId ? 'active' : ''}`} onClick={() => { setCatalogId(catalog.id); }}>
                  <div><strong>{catalog.name}</strong><span>{catalog.source} · {catalog.product_count} products · imported {when(catalog.created_at)}</span></div>
                  {catalog.id === catalogId && <span className="ap-status approved"><Check size={13} /> Active</span>}
                </button>
              ))}
              {(!data?.catalogs || data.catalogs.length === 0) && <p className="ap-hint">No catalogs in this workspace yet. Import mock.shop to get started.</p>}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
