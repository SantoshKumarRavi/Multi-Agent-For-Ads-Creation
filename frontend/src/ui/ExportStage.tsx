import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Check, CheckCircle2, Copy, Download, ExternalLink, FileSpreadsheet, Loader2, RefreshCw, ShieldCheck, Trash2, UploadCloud } from 'lucide-react';
import type { RenderRecord } from '../lib/storage';
import type { TemplateConfig } from '../lib/templates';
import { buildMetaFeedCsv, downloadText, humanBytes, productFileName } from '../lib/export';
import { downloadBlob } from '../lib/storage';

type Props = {
  records: RenderRecord[]; config: TemplateConfig; busy: boolean;
  publishingIds: Record<string, boolean>; publishingAll: boolean; copiedId: string | null;
  onPublish: (record: RenderRecord) => void; onPublishAll: (records: RenderRecord[]) => void;
  onApprove: (id: string) => void; onReject: (id: string) => void; onDelete: (id: string) => void;
  onCopy: (id: string, url: string) => void; onAudit: () => void; onBackToRender: () => void;
};

const LATEST_LABEL = 'Newest render per SKU';

// Step 4: publish approved reels to public HTTPS URLs and export a Meta-ready catalog feed.
export default function ExportStage(props: Props) {
  const { records, config, busy, publishingIds, publishingAll, copiedId } = props;
  const [downloadingAll, setDownloadingAll] = useState(false);
  const feed = useMemo(() => buildMetaFeedCsv(records, config.brandName || 'Catalog Brand'), [records, config.brandName]);
  const approved = records.filter(record => record.status === 'approved');
  const unhosted = approved.filter(record => !record.publicUrl);
  const hosted = approved.filter(record => record.publicUrl);
  const nonHttpsHosts = hosted.filter(record => !/^https:\/\//i.test(record.publicUrl || ''));
  const pendingReview = records.filter(record => record.status === 'pending');

  async function downloadAll() {
    if (downloadingAll) return;
    setDownloadingAll(true);
    for (const record of approved) {
      downloadBlob(record.blob, productFileName(record.title, record.preset, record.extension));
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    setDownloadingAll(false);
  }

  function downloadFeed() {
    downloadText(feed.csv, `meta-catalog-video-feed-${config.brandName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'brand'}.csv`);
  }

  return (
    <div className="stage export-stage">
      <div className="section-head compact">
        <p className="eyebrow">PUBLISH &amp; EXPORT</p>
        <h2>Ship approved reels to <span className="serif accent">Meta &amp; beyond.</span></h2>
        <p>Publishing uploads each approved MP4 once and returns a public HTTPS URL. The feed CSV then attaches that URL as <code>video[0].url</code> on your catalog rows.</p>
      </div>

      <div className="export-stats">
        <div className="export-stat"><span className="stat-icon"><CheckCircle2 size={18} /></span><strong>{approved.length}</strong><span>approved reels</span></div>
        <div className="export-stat"><span className="stat-icon"><UploadCloud size={18} /></span><strong>{hosted.length}</strong><span>hosted on public URL</span></div>
        <div className="export-stat"><span className="stat-icon"><FileSpreadsheet size={18} /></span><strong>{feed.included.length}</strong><span>feed-ready rows</span></div>
        <div className="export-stat"><span className="stat-icon"><AlertTriangle size={18} /></span><strong>{pendingReview.length}</strong><span>awaiting review</span></div>
      </div>

      <div className="export-actions">
        <button type="button" className="btn accent" onClick={() => props.onPublishAll(unhosted)} disabled={publishingAll || busy || unhosted.length === 0}>
          {publishingAll ? <><Loader2 size={17} className="spin" /> Publishing {unhosted.length} reel{unhosted.length === 1 ? '' : 's'}…</> : <><UploadCloud size={17} /> Publish approved reels ({unhosted.length})</>}
        </button>
        <button type="button" className="btn dark-green" onClick={downloadFeed} disabled={feed.included.length === 0} title={feed.included.length === 0 ? 'Approve and publish at least one reel with an HTTPS image_link first.' : 'Download Meta catalog feed CSV'}>
          <Download size={17} /> Download Meta feed CSV ({feed.included.length})
        </button>
        <button type="button" className="btn ghost" onClick={downloadAll} disabled={downloadingAll || approved.length === 0}>
          {downloadingAll ? <><Loader2 size={16} className="spin" /> Preparing…</> : <><Download size={16} /> Download approved MP4s ({approved.length})</>}
        </button>
        <button type="button" className="btn ghost" onClick={props.onAudit}><ShieldCheck size={16} /> Get custom catalog audit</button>
      </div>

      {feed.included.length === 0 && (
        <div className="export-callout">
          <AlertTriangle size={18} />
          <div>
            <strong>Your feed CSV needs at least one feed-ready reel.</strong>
            <span>{records.length === 0 ? 'Render reels first.' : pendingReview.length > 0 ? 'Approve a reel, then publish it to a public URL.' : unhosted.length > 0 ? 'Publish one approved reel to get its public HTTPS URL.' : nonHttpsHosts.length > 0 ? `Published URLs must be HTTPS for Meta. This is a local HTTP preview (${nonHttpsHosts[0].publicUrl?.replace(/\/api\/.*/, '')}); the production site publishes HTTPS links automatically.` : feed.missingImages.length > 0 ? `These reels have local or non-HTTPS image links (${feed.missingImages.slice(0, 3).join(', ')}). Re-import the catalog with HTTPS image URLs so Meta can fetch image_link.` : 'Approve and publish a reel to add rows.'}</span>
          </div>
          <button type="button" className="btn small ghost" onClick={props.onBackToRender}>Back to review <ArrowRight size={14} /></button>
        </div>
      )}

      {records.length > 0 && (
        <div className="export-table-wrap">
          <div className="export-table-head"><h3>Render library <span className="muted-inline">· saved on this device · {LATEST_LABEL} enters the feed</span></h3><span className="render-count">{records.length} file{records.length === 1 ? '' : 's'}</span></div>
          <div className="export-table-scroll">
            <table className="export-table">
              <thead>
                <tr><th>Product / creative</th><th>File</th><th>Review</th><th>Public URL</th><th>Feed</th><th aria-label="Actions" /></tr>
              </thead>
              <tbody>
                {records.map(record => {
                  const inFeed = feed.included.some(item => item.id === record.id);
                  const imageOk = /^https:\/\//i.test(record.imageLink || '');
                  const isLatest = !records.some(other => other.id !== record.id && other.productId === record.productId && other.createdAt > record.createdAt);
                  return (
                    <tr key={record.id} className={inFeed ? 'row-ready' : ''}>
                      <td>
                        <div className="table-product">
                          {record.poster ? <img src={record.poster} alt="" /> : <span className="poster-fallback" />}
                          <div>
                            <strong>{record.title}</strong>
                            <span>{record.presetName} · {record.duration}s · {record.width}×{record.height}{isLatest ? '' : ' · older render'}</span>
                          </div>
                        </div>
                      </td>
                      <td><span className="mono-small">{record.mime.includes('mp4') ? 'MP4' : 'WebM'} · {humanBytes(record.bytes)}</span></td>
                      <td>
                        <span className={`status-pill ${record.status}`}>{record.status === 'approved' ? 'Approved' : record.status === 'rejected' ? 'Rejected' : 'Pending'}</span>
                        {record.status === 'pending' && <button type="button" className="link-btn small" onClick={() => props.onApprove(record.id)}>Approve now</button>}
                      </td>
                      <td>
                        {record.publicUrl ? (
                          <div className="table-url">
                            <a href={record.publicUrl} target="_blank" rel="noreferrer" title={record.publicUrl}>{record.publicUrl.replace(/^https:\/\//, '').slice(0, 34)}…</a>
                            <button type="button" className="icon-btn tiny" onClick={() => props.onCopy(record.id, record.publicUrl!)} aria-label="Copy URL">{copiedId === record.id ? <Check size={14} /> : <Copy size={14} />}</button>
                            <a className="icon-btn tiny" href={record.publicUrl} target="_blank" rel="noreferrer" aria-label="Open URL"><ExternalLink size={14} /></a>
                          </div>
                        ) : record.cloudError ? (
                          <span className="table-warn" title={record.cloudError}><AlertTriangle size={14} /> Publish failed</span>
                        ) : (
                          <button type="button" className="btn tiny dark-green" onClick={() => props.onPublish(record)} disabled={Boolean(publishingIds[record.id])}>
                            {publishingIds[record.id] ? <><Loader2 size={13} className="spin" /> Publishing</> : 'Publish'}
                          </button>
                        )}
                      </td>
                      <td>
                        {inFeed ? <span className="feed-ok"><CheckCircle2 size={15} /> In feed</span>
                          : record.status !== 'approved' && isLatest ? <span className="feed-skip">Approve first</span>
                          : record.status === 'approved' && !record.publicUrl ? <span className="feed-skip">Publish URL</span>
                          : record.status === 'approved' && record.publicUrl && !/^https:\/\//i.test(record.publicUrl) ? <span className="feed-skip">Needs HTTPS host</span>
                          : record.status === 'approved' && !imageOk ? <span className="feed-skip">Needs HTTPS image</span>
                          : <span className="feed-skip">Not in feed</span>}
                      </td>
                      <td>
                        <div className="table-actions">
                          <button type="button" className="icon-btn tiny" title={`Download ${record.extension.toUpperCase()}`} onClick={() => downloadBlob(record.blob, productFileName(record.title, record.preset, record.extension))}><Download size={15} /></button>
                          {record.status === 'approved' && <button type="button" className="icon-btn tiny" title="Move back to review" onClick={() => props.onReject(record.id)}><RefreshCw size={14} /></button>}
                          <button type="button" className="icon-btn tiny danger" title="Delete render" onClick={() => props.onDelete(record.id)}><Trash2 size={15} /></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="export-specs">
        <div>
          <h4>What's inside the feed CSV</h4>
          <p>Columns: <code>id, title, description, availability, condition, price, link, image_link, brand, video[0].url</code>. One row per SKU, UTF-8 with BOM, quoted for Excel and Commerce Manager.</p>
        </div>
        <div>
          <h4>Requirements we enforce</h4>
          <p>Reel must be <strong>approved</strong>, hosted on a public <strong>HTTPS</strong> URL, and the catalog item must carry an <strong>HTTPS image_link</strong>. Pending, rejected or unhosted renders are skipped automatically.</p>
        </div>
        <div>
          <h4>Server asleep or offline?</h4>
          <p>Every MP4 is stored in your browser. Download the files and upload them to your own CDN or Ads Manager if public hosting is unavailable — your approved files remain here after refresh.</p>
        </div>
      </div>
    </div>
  );
}
