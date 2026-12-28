import type { MutableRefObject } from 'react';
import { AlertTriangle, ArrowRight, Check, Clapperboard, Eye, Film, Loader2, Pencil, RotateCcw, Square } from 'lucide-react';
import { RENDER_CONCURRENCY, type Product } from '../lib/catalog';
import type { TemplateConfig } from '../lib/templates';
import { PRESET_BY_ID } from '../lib/templates';
import type { RenderRecord } from '../lib/storage';
import { frameSizeFor } from '../lib/renderer';
import { formatDurationLabel } from '../lib/export';
import ReviewCard from './ReviewCard';

export type JobState = { status: 'queued' | 'rendering' | 'done' | 'error' | 'cancelled'; elapsed: number; error?: string };

type Props = {
  targets: Product[]; jobs: Record<string, JobState>; sessionRecords: RenderRecord[]; config: TemplateConfig;
  busy: boolean; overallElapsed: number; miniCanvases: MutableRefObject<Record<string, HTMLCanvasElement | null>>;
  publishingIds: Record<string, boolean>; copiedId: string | null;
  onCancel: () => void; onReEdit: () => void; onContinue: () => void; onRenderAgain: () => void;
  onApprove: (id: string) => void; onReject: (id: string) => void; onDelete: (id: string) => void;
  onPublish: (record: RenderRecord) => void; onCopy: (id: string, url: string) => void;
};

// Step 3: live render queue with real recording canvases, timers and review cards.
export default function RenderStage(props: Props) {
  const { targets, jobs, sessionRecords, config, busy, overallElapsed, miniCanvases, publishingIds, copiedId } = props;
  const size = frameSizeFor(config);
  const canvasWidth = 270; const canvasHeight = Math.round((canvasWidth * size.height) / size.width);
  const jobList = Object.values(jobs);
  const doneCount = jobList.filter(job => job.status === 'done').length;
  const errorCount = jobList.filter(job => job.status === 'error' || job.status === 'cancelled').length;
  const hasWork = jobList.length > 0 || sessionRecords.length > 0;
  const allSettled = !busy && jobList.length > 0 && jobList.every(job => job.status === 'done' || job.status === 'error' || job.status === 'cancelled');

  if (!hasWork) {
    return (
      <div className="empty-panel">
        <span className="empty-icon"><Clapperboard size={28} /></span>
        <h2>No reels rendered yet</h2>
        <p>Pick your SKUs and a template, then hit <strong>Render</strong>. Each reel encodes in this tab — no upload queue, no waiting on a server.</p>
        <button type="button" className="btn accent" onClick={props.onReEdit}>Back to template <ArrowRight size={16} /></button>
      </div>
    );
  }

  const renderActions = busy ? (
    <button type="button" className="btn small ghost danger" onClick={props.onCancel}><Square size={13} fill="currentColor" /> Cancel renders</button>
  ) : (
    <>
      <button type="button" className="btn small ghost" onClick={props.onReEdit}><Pencil size={15} /> Edit template</button>
      <button type="button" className="btn small ghost" onClick={props.onRenderAgain}><RotateCcw size={15} /> Render again</button>
      <button type="button" className="btn small accent" onClick={props.onContinue}>Review &amp; export <ArrowRight size={15} /></button>
    </>
  );

  return (
    <div className="stage">
      {jobList.length > 0 ? (
        <div className={`render-summary ${busy ? 'working' : allSettled && !errorCount ? 'complete' : ''}`}>
          <div className="render-summary-copy">
            {busy ? <Loader2 size={22} className="spin" /> : errorCount ? <AlertTriangle size={22} /> : <Check size={22} />}
            <div>
              <strong>{busy ? `Rendering ${targets.length} reel${targets.length === 1 ? '' : 's'} · up to ${Math.min(RENDER_CONCURRENCY, targets.length)} in parallel` : allSettled ? `Batch finished in ${overallElapsed.toFixed(1)}s` : 'Batch ready to review'}</strong>
              <span>{busy ? `${overallElapsed.toFixed(1)}s elapsed · encoding 30 fps H.264 + AAC on this device · keep this tab open` : `${doneCount} of ${targets.length} rendered${errorCount ? ` · ${errorCount} failed` : ''} · ${formatDurationLabel(config.duration)} each · ${PRESET_BY_ID[config.preset].name} template`}</span>
            </div>
          </div>
          <div className="render-summary-actions">{renderActions}</div>
        </div>
      ) : (
        <div className="render-summary">
          <div className="render-summary-copy">
            <Check size={22} />
            <div>
              <strong>Saved reels on this device</strong>
              <span>{sessionRecords.length} earlier render{sessionRecords.length === 1 ? '' : 's'} restored from this browser for the loaded catalog</span>
            </div>
          </div>
          <div className="render-summary-actions">{renderActions}</div>
        </div>
      )}

      {jobList.length > 0 && (
        <div className="jobs-grid">
          {targets.map((product, index) => {
            const job = jobs[product.id] ?? { status: 'queued', elapsed: 0 };
            const pct = Math.min(100, Math.round((job.elapsed / config.duration) * 100));
            return (
              <article key={product.id} className={`job-card job-${job.status}`}>
                <div className="job-preview">
                  <canvas
                    width={canvasWidth} height={canvasHeight}
                    ref={element => { miniCanvases.current[product.id] = element; }}
                    aria-label={`${product.title} live render preview`}
                  />
                  <div className="job-overlay">
                    {job.status === 'rendering' && <span className="job-live"><span className="live-dot" /> ENCODING {job.elapsed.toFixed(1)}s</span>}
                    {job.status === 'queued' && <span className="job-state"><Loader2 size={16} className="spin" /> Queued…</span>}
                    {job.status === 'done' && <span className="job-state done"><Check size={16} /> Recorded</span>}
                    {job.status === 'error' && <span className="job-state fail"><AlertTriangle size={16} /> Render failed</span>}
                    {job.status === 'cancelled' && <span className="job-state fail"><Square size={14} /> Cancelled</span>}
                  </div>
                </div>
                <div className="job-info">
                  <span className="job-index">REEL {String(index + 1).padStart(2, '0')} · {size.width}×{size.height}</span>
                  <strong>{product.title}</strong>
                  <div className="progress-track"><span style={{ width: `${job.status === 'done' ? 100 : pct}%` }} /></div>
                  <div className="job-meta">
                    <span>{job.status === 'done' ? 'Saved to device' : `${Math.min(config.duration, job.elapsed).toFixed(1)}s / ${config.duration.toFixed(1)}s`}</span>
                    <span>{pct}%</span>
                  </div>
                  {job.error && <p className="job-error">{job.error}</p>}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {sessionRecords.length > 0 && (
        <section className="review-section">
          <div className="review-section-head">
            <div>
              <p className="eyebrow">REVIEW THE RECORDED FILES</p>
              <h2>Play it, judge it, <span className="serif accent">approve it.</span></h2>
            </div>
            <span className="review-count"><Film size={16} /> {sessionRecords.length} recorded file{sessionRecords.length === 1 ? '' : 's'}</span>
          </div>
          <div className="review-list">
            {sessionRecords.map(record => (
              <ReviewCard
                key={record.id} record={record} publishing={Boolean(publishingIds[record.id])} copied={copiedId === record.id}
                onApprove={props.onApprove} onReject={props.onReject} onDelete={props.onDelete} onPublish={props.onPublish} onCopy={props.onCopy}
              />
            ))}
          </div>
          {!busy && (
            <div className="review-footer">
              <button type="button" className="btn accent" onClick={props.onContinue}>Continue to publish &amp; export <ArrowRight size={16} /></button>
              {sessionRecords.some(record => record.status === 'pending') && <span className="mini-note"><Eye size={14} /> Approve or reject each reel before exporting your feed.</span>}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
