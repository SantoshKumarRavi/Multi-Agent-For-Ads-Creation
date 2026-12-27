import { useEffect, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Loader2, Play, RefreshCw, Trash2, UploadCloud, X } from 'lucide-react';
import type { RenderRecord } from '../lib/storage';
import { downloadBlob } from '../lib/storage';
import { formatDurationLabel, humanBytes, productFileName } from '../lib/export';
import { formatMoney } from '../lib/catalog';

type Props = {
  record: RenderRecord;
  publishing?: boolean;
  copied?: boolean;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
  onDelete: (id: string) => void;
  onPublish: (record: RenderRecord) => void;
  onCopy: (id: string, url: string) => void;
};

// Plays the actual recorded video file (Blob from IndexedDB) with review + publish actions.
export default function ReviewCard({ record, publishing, copied, onApprove, onReject, onDelete, onPublish, onCopy }: Props) {
  const [videoUrl, setVideoUrl] = useState('');
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const url = URL.createObjectURL(record.blob);
    setVideoUrl(url); setPlaying(false);
    return () => URL.revokeObjectURL(url);
  }, [record.blob]);

  const price = formatMoney(record.price, record.currency, { cents: !Number.isInteger(record.price) });
  const filename = productFileName(record.title, record.preset, record.extension);

  return (
    <article className={`review-card status-${record.status}`}>
      <div className="review-video">
        {videoUrl ? (
          <video
            key={videoUrl}
            src={videoUrl}
            poster={record.poster || undefined}
            controls
            playsInline
            loop
            preload="metadata"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
          />
        ) : (
          <div className="review-poster" style={record.poster ? { backgroundImage: `url(${record.poster})` } : undefined} />
        )}
        {!playing && videoUrl && <span className="video-hint"><Play size={14} fill="currentColor" /> Play recorded {record.extension.toUpperCase()}</span>}
      </div>
      <div className="review-body">
        <div className="review-head">
          <div>
            <span className="review-eyebrow">{record.presetName} · {formatDurationLabel(record.duration)} · {price}</span>
            <h3>{record.title}</h3>
          </div>
          <span className={`status-pill ${record.status}`}>
            {record.status === 'approved' ? <><Check size={14} /> Approved</> : record.status === 'rejected' ? <><X size={14} /> Rejected</> : 'Needs review'}
          </span>
        </div>
        <div className="meta-chips">
          <span>{record.width}×{record.height}</span>
          <span>{record.mime.includes('mp4') ? 'H.264 MP4' : 'WebM'}</span>
          <span>{humanBytes(record.bytes)}</span>
          <span>{record.hasAudio ? 'AAC music bed' : 'Silent'}</span>
        </div>

        {record.publicUrl ? (
          <div className="public-link-box">
            <div className="public-link-head"><span className="live-dot" /> Hosted · public HTTPS URL</div>
            <div className="public-link-row">
              <input readOnly value={record.publicUrl} onFocus={event => event.currentTarget.select()} aria-label="Public video URL" />
              <button type="button" className="icon-btn" onClick={() => onCopy(record.id, record.publicUrl!)} aria-label="Copy public URL">{copied ? <Check size={16} /> : <Copy size={16} />}</button>
              <a className="icon-btn" href={record.publicUrl} target="_blank" rel="noreferrer" aria-label="Open public URL"><ExternalLink size={16} /></a>
            </div>
          </div>
        ) : record.cloudError ? (
          <p className="cloud-error"><UploadCloud size={15} /> {record.cloudError}</p>
        ) : null}

        <div className="review-actions">
          <button type="button" className={`btn small ${record.status === 'approved' ? 'accent' : 'outline light'}`} onClick={() => onApprove(record.id)} disabled={publishing}><Check size={15} /> {record.status === 'approved' ? 'Approved' : 'Approve'}</button>
          <button type="button" className={`btn small ghost ${record.status === 'rejected' ? 'danger' : ''}`} onClick={() => onReject(record.id)} disabled={publishing}><X size={15} /> Reject</button>
          <button type="button" className="btn small ghost" onClick={() => downloadBlob(record.blob, filename)}><Download size={15} /> Download {record.extension.toUpperCase()}</button>
          {!record.publicUrl && (
            <button type="button" className="btn small dark-green" onClick={() => onPublish(record)} disabled={publishing}>
              {publishing ? <><Loader2 size={15} className="spin" /> Publishing…</> : record.cloudError ? <><RefreshCw size={15} /> Retry publish</> : <><UploadCloud size={15} /> Publish for Meta</>}
            </button>
          )}
          <button type="button" className="icon-btn danger subtle" onClick={() => onDelete(record.id)} aria-label="Delete render" title="Delete render from this device"><Trash2 size={16} /></button>
        </div>
      </div>
    </article>
  );
}
