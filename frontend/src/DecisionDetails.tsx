import { useEffect, useState } from 'react';
import { reelFailure } from './reel-failure';
import { api, ApiError, post } from './api';

type Shot = {id:string;ordinal:number;version:number;status:string;plan:any;decision:any;actual_mode:string|null;critic:any;comment:string|null;asset_id:string|null;progress:any};
type Detail = {reel:any;shots:Shot[];reservations:any[];events:any[];calls:any[];sourceAssetId:string|null;jobs:any[];shotEvents:any[];claimsReviews?:any[]};
// Small formatting helpers keep labels consistent across shot history, budgets, and provider-call details.
const mode = (value:string|null|undefined) => value==='video'?'AI image-to-video':value==='cheap_motion'?'Still-photo motion':value||'Not recorded';
const value = (n:any) => n===null||n===undefined?'Unavailable':Number.isFinite(Number(n))?Number(n).toFixed(Number(n)%1?2:0):String(n);
const time = (v:any) => v?new Date(v).toLocaleString():'Not recorded';

function workflowSteps(detail:Detail, shots:Shot[], reelStatus:string) {
  const manual = detail.reel.manual_selection || detail.reel.selection?.reason === 'Selected by the workspace';
  const state = (operations:string[], fallback='Not reached') => {
    const call = detail.calls.filter(c=>operations.includes(c.operation)).at(-1);
    if (!call) return fallback;
    if (call.status === 'succeeded') return 'Provider call completed';
    if (call.status === 'failed' || call.status === 'uncertain') return reelStatus==='queued' ? 'Retry queued' : 'Stopped';
    if (call.status === 'retryable') return 'Waiting for retry';
    return 'In progress';
  };
  const review = detail.claimsReviews?.at(-1);
  const reviewState = state(['claims_reviewer','director_refinement']);
  const finished = shots.filter(s=>s.status==='complete').length;
  return [
    ['Planner', manual ? 'Skipped · product selected in the workspace'
      : detail.calls.some(c=>c.operation==='planner'&&c.status==='succeeded') ? 'Complete · product selected by the Planner'
      : 'Product selected · no Planner call recorded'],
    ['Director', shots.length ? `Complete · ${shots.length} shot plans saved` : state(['director'],reelStatus==='directing'?'In progress':'Not reached')],
    ['Product claims review', reviewState==='In progress'||reviewState==='Waiting for retry'||reviewState==='Stopped' ? reviewState
      : review?.status==='pass' ? 'Passed' : review?.status==='revise' ? 'Changes requested' : review?.status==='uncertain' ? 'Uncertain'
      : reviewState==='Provider call completed' ? 'Awaiting a recorded review decision' : reviewState],
    ['Budget Agent', shots.length&&shots.every(s=>s.decision?.mode) ? 'Complete · shot recommendations saved' : state(['budget'])],
    ['Shot production', reelStatus==='making'||reelStatus==='waiting_provider'||finished ? `${finished} of ${shots.length} shots finished` : 'Not reached'],
    ['Reel assembly', reelStatus==='complete' ? 'Complete · preview ready' : finished&&finished===shots.length ? 'Waiting for final assembly' : 'Not reached'],
  ];
}

// Reusable display/editor for internal caps; parent supplies the save callback so API work stays centralized.
function BudgetCard({budget:b,editing,save}:{budget:any;editing:boolean;save:(scope:string,seconds:number,credits:number)=>Promise<void>}) {
  const [seconds,setSeconds]=useState(String(b.seconds_limit)),[credits,setCredits]=useState(String(b.credits_limit));
  const [saving,setSaving]=useState(false),[message,setMessage]=useState('');
  return <div className="budget-card">
    <div className="eyebrow">APP LIMIT · {b.scope==='brand'?'THIS BRAND':'SHARED VIDEO ACCOUNT'}</div>
    <h3>{value(b.remaining_seconds)} <small>generated-video seconds left</small></h3>
    <p>{value(b.seconds_used)} used + {value(b.seconds_reserved)} reserved of {value(b.seconds_limit)} seconds</p>
    <p>{value(b.remaining_credits)} app credits left · {value(b.credits_used)} used + {value(b.credits_reserved)} reserved of {value(b.credits_limit)}</p>
    <div className="bar"><i style={{width:`${Number(b.seconds_limit)?Math.min(100,100*(Number(b.seconds_used)+Number(b.seconds_reserved))/Number(b.seconds_limit)):0}%`}}/></div>
    <small>These are application limits. Generated-video seconds measure clip duration. Hugging Face GPU seconds measure compute time, so their values cannot be converted directly.</small>
    {editing&&<form className="budget-form" onSubmit={e=>{e.preventDefault();setSaving(true);setMessage('');void save(b.scope==='brand'?'brand':'shared',Number(seconds),Number(credits)).then(()=>setMessage('Limits saved.')).catch(e=>setMessage(e.message)).finally(()=>setSaving(false));}}>
      <label>Total video seconds<input type="number" min="0" max="1000000" step="0.1" required value={seconds} onChange={e=>setSeconds(e.target.value)}/></label>
      <label>Total app credits<input type="number" min="0" max="1000000" step="1" required value={credits} onChange={e=>setCredits(e.target.value)}/></label>
      <button className="outline" disabled={saving}>Save limit</button>{message&&<p role="status">{message}</p>}
    </form>}
  </div>;
}

// Budget tab: display app caps separately from provider-reported balances and offer refresh/edit actions.
export function QuotaPanel({budgets,quotas,refresh,canManageBudget,saveLimits}:{budgets:any[];quotas:any[];refresh:()=>void;canManageBudget:boolean;saveLimits:(scope:string,seconds:number,credits:number)=>Promise<void>}) {
  const [editing,setEditing]=useState(false);
  return <section className="quota-section" aria-label="Budgets and provider quotas">
    <div className="section-heading"><div><h2>Budget &amp; provider quota</h2><p>Updated automatically. App limits and external provider balances are tracked separately.</p></div><button className="outline" onClick={refresh}>Refresh quota</button></div>
    {canManageBudget&&<label className="budget-admin"><input type="checkbox" checked={editing} onChange={e=>setEditing(e.target.checked)}/> Enable admin editing for testing</label>}
    <div className="budget-grid">
      {quotas.map(q=><div className="budget-card" key={q.provider}>
        <div className="eyebrow">{q.provider.toUpperCase()} · {q.source==='provider_api'?'PROVIDER REPORTED':q.source==='local'?'LOCAL':'NOT PROVIDED'}</div>
        <h3>{q.remaining==null?'Unavailable':value(q.remaining)} <small>{q.remaining==null?'':`${q.unit} remaining`}</small></h3>
        {q.provider==='huggingface'&&q.remaining!=null&&<p>{value(q.allowance)} GPU seconds allowance · {q.runsRemaining??'Unknown'} runs left</p>}
        {q.note&&<p>{q.note}</p>}{q.resetAt&&<p>Provider reset {time(q.resetAt)}</p>}
        {q.provider==='gemini'&&<p><a className="provider-link" href="https://aistudio.google.com/usage" target="_blank" rel="noreferrer">Open Google AI Studio usage ↗</a><br/>Sign in and select your project to view usage and limits.</p>}
        {q.provider==='groq'&&<p><a className="provider-link" href="https://console.groq.com/settings/limits" target="_blank" rel="noreferrer">Open Groq rate limits ↗</a><br/>Sign in and select your organization to view its limits.</p>}
        {q.syncedAt&&<small>Last checked {time(q.syncedAt)}{q.stale?' · Saved value may be stale':''}</small>}
        {q.refreshError&&<p className="quota-error">{q.refreshError}. {q.remaining!=null?'Showing the last saved value.':'Current balance unavailable.'}</p>}
      </div>)}
      {budgets.map(b=><BudgetCard key={b.id} budget={b} editing={editing} save={saveLimits}/>)}
    </div>
  </section>;
}

// Per-reel explainability panel: fetch saved shot versions/events/calls and expose targeted redo actions.
export function DecisionDetails({reelId,reelStatus,comments,setComments,action,busy,refreshToken}:{reelId:string;reelStatus:string;comments:Record<string,string>;setComments:(v:Record<string,string>)=>void;action:(fn:()=>Promise<unknown>)=>void;busy:boolean;refreshToken:string}) {
  const [detail,setDetail]=useState<Detail|null>(null),[error,setError]=useState<ApiError|null>(null);
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const body = await api<Detail>(`/reels/${reelId}/details`,{signal:controller.signal});
        if (!body?.reel || !Array.isArray(body.shots) || !Array.isArray(body.calls) ||
            !Array.isArray(body.jobs) || !Array.isArray(body.reservations) ||
            !Array.isArray(body.events) || !Array.isArray(body.shotEvents)) {
          throw new ApiError('The workspace received an unexpected response.',200,'unexpected');
        }
        if (!controller.signal.aborted) { setDetail(body); setError(null); }
      } catch (cause) {
        if (controller.signal.aborted) return;
        const failure = cause instanceof ApiError ? cause : new ApiError('Could not load reel details.',0,'connection');
        setError(failure);
        if (failure.retryable) timer = setTimeout(()=>void load(),5000);
      }
    }
    void load();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[reelId,refreshToken,reload]);
  const refreshNotice = error && <div className="error progress-error" role="status">
    <strong>Reel details could not be refreshed</strong>
    <p>{error.message}</p>
    {detail&&<p>Showing the last loaded details.</p>}
    {error.retryable&&<p>Reel details will refresh automatically.</p>}
    <button onClick={()=>setReload(n=>n+1)}>Refresh details</button>
  </div>;
  if(!detail)return refreshNotice||<p>Loading the saved plan and decisions…</p>;
  const latest=detail.shots.filter(s=>!detail.shots.some(other=>other.ordinal===s.ordinal&&other.version>s.version));
  const failedJob = reelStatus === 'needs_person'
    ? detail.jobs.filter(job => job.status === 'needs_person').at(-1)
    : undefined;
  const failure = failedJob && reelFailure(failedJob, detail.calls);
  return <div className="decision-details">
    {refreshNotice}
    {!error&&failure&&<div className="error progress-error" role="alert">
      <strong>{failure.title}</strong><p>{failure.description}</p><p>{failure.action}</p>
      {failure.canRetry&&failedJob.id&&<button disabled={busy} onClick={()=>action(()=>post(`/jobs/${failedJob.id}/retry`))}>Retry reel</button>}
    </div>}
    <div className="decision-heading"><div><h3>Why this product was selected</h3><p>{detail.reel.selection?.reason||'Reason unavailable'}</p></div>{detail.reel.selection?.score!=null&&<div className="score">{detail.reel.selection.score}<small>score / 100</small></div>}</div>
    <div className="decision-heading"><div><h3>Workflow progress</h3>
      <dl className="workflow-steps">{workflowSteps(detail,latest,reelStatus).map(([step,status])=><div key={step}><dt>{step}</dt><dd>{status}</dd></div>)}</dl>
      {reelStatus==='complete'&&<p>Human review <strong>{detail.reel.review_status}</strong></p>}
    </div></div>
    {latest.map(shot=>{
      const versions=detail.shots.filter(s=>s.ordinal===shot.ordinal);
      const shotReservations=detail.reservations.filter(r=>r.id.startsWith(shot.id+':i2v:'));
      const shotEvents=detail.events.filter(e=>e.reservation_id.startsWith(shot.id+':i2v:'));
      const calls=detail.calls.filter(c=>versions.some(v=>c.call_key.includes(':'+v.id+':')));
      const generated=calls.some(c=>c.call_key.includes(':'+shot.id+':')&&c.operation==='image_to_video'&&c.status==='succeeded');
      const critic=shot.critic?.result;
      const warning=shot.critic?.warning;
      const canGenerate=versions.at(-1)?.id===shot.id&&((shot.status!=='complete'&&reelStatus==='needs_person'&&shot.decision?.mode==='video'&&failure?.canRetry===false)||(shot.status==='complete'&&reelStatus==='complete'&&shot.decision?.mode==='video'));
      const waiting=shot.progress?.stage==='waiting_provider'||(shotEvents.some(e=>e.outcome==='waiting')&&!shotReservations.length&&shot.status!=='complete');
      const gate=shotReservations.some(r=>r.status==='reserved')?'Approved · budget reserved':shotReservations.some(r=>r.status==='consumed')?'Approved · usage recorded':shotReservations.length?'Released · no usage charged':waiting?'Waiting · provider capacity busy':shotEvents.some(e=>e.outcome==='denied')?'Not approved · reservation denied':shot.decision?.mode==='cheap_motion'?'Not needed · still-photo motion':warning?'Not recorded · see fallback reason':'Not recorded';
      return <article className="detail-shot" key={shot.id}>
        <div className="shot-top"><strong>Shot {shot.ordinal} · {shot.plan?.type||'unknown'}</strong><span>{shot.plan?.durationSeconds??'—'}s · version {shot.version}</span></div>
        {shot.progress&&<div className={`shot-progress ${shot.progress.state==='running'?'is-running':''} ${shot.progress.state==='needs_person'?'is-blocked':''}`}><i/><div><strong>{shot.progress.state==='running'?'In progress':shot.progress.state==='complete'?'Complete':shot.progress.state==='needs_person'?'Needs attention':'Queued'} · {String(shot.progress.stage||'').replaceAll('_',' ')}</strong><p>{detail.reel.status==='complete'&&shot.progress.state==='complete'?'Finished reel is assembled and ready for human review.':shot.progress.message}</p><small>Updated {time(shot.progress.updated_at)}</small></div></div>}
        <p><b>Director plan</b> {shot.plan?.visual}</p><p><b>On-screen text</b> {shot.plan?.onScreenText}</p><p><b>Voice-over</b> {shot.plan?.voiceOver}</p>
        <div className="decision-block"><div className="eyebrow">BUDGET AGENT RECOMMENDATION</div><strong>{mode(shot.decision?.mode)}</strong><p>{shot.decision?.reason||'No reason recorded.'}</p>
          <p>{shot.decision?.estimated_video_seconds!==undefined?`Estimated ${value(shot.decision.estimated_video_seconds)} generated-video seconds and ${value(shot.decision.estimated_app_credits)} app credits.`:'Original estimate was not saved for this shot.'}</p>
        </div>
        <div className="decision-block gate"><div className="eyebrow">APPLICATION BUDGET GATE</div><strong>{gate}</strong>
          {shotReservations.map(r=><p key={r.id}>{value(r.seconds)} video seconds · {value(r.credits)} app credits · {r.status}</p>)}
          {shotEvents.map((e,i)=><p key={i}>{e.outcome}: {e.reason} · {time(e.created_at)}</p>)}
          {!shotReservations.length&&!shotEvents.length&&shot.decision?.mode==='video'&&<p>Earlier versions did not record the exact gate decision. Do not infer an approval.</p>}
          {warning&&<p className="fallback"><b>Fallback or issue</b> {warning}</p>}
          <p><b>Final method</b> {mode(shot.actual_mode)} · {shot.status.replaceAll('_',' ')}</p>
        </div>
        <div className="decision-block"><div className="eyebrow">PRODUCT IDENTITY CRITIC</div>
          {critic?<><strong>{critic.verdict?.toUpperCase()||'UNKNOWN'} · {critic.confidence!=null?`${Math.round(critic.confidence*100)}% confidence`:'confidence unavailable'}</strong><p>{critic.explanation}</p><dl className="critic-checks">{['shape','colour','logo','text'].map(key=><div key={key}><dt>{key}</dt><dd>{critic[key]||'Not recorded'}</dd></div>)}</dl></>:<p>{shot.actual_mode==='cheap_motion'?'Used the source photo for deterministic motion. An AI critic result was not recorded for this shot.':'No critic verdict recorded yet.'}</p>}
        </div>
        {shot.asset_id&&<div className="raw-evidence"><div className="eyebrow">FINISHED SHOT</div><video controls preload="metadata" src={`/api/assets/${shot.asset_id}`} aria-label={`Finished shot ${shot.ordinal}`}/></div>}
        {generated&&<div className="raw-evidence"><div className="eyebrow">GENERATION EVIDENCE</div><p>This is the original model output before captions and assembly. It may differ subtly from the source. Compare it with the source photo.</p><div className="raw-comparison">{detail.sourceAssetId&&<img src={`/api/assets/${detail.sourceAssetId}`} alt="Original product photo"/>}<video controls preload="metadata" src={`/api/shots/${shot.id}/generated`} aria-label="Original image-to-video output"/></div><p>Model output is shown for inspection. The critic verdict above records whether it was accepted for the finished shot.</p></div>}
        <details className="shot-history"><summary>View version history and provider calls</summary>
          {versions.map(v=><div key={v.id}><p><b>Version {v.version}</b> · {mode(v.actual_mode)} · {v.status}{v.comment?` · Comment: ${v.comment}`:''}</p>{v.critic?.warning&&<p>{v.critic.warning}</p>}</div>)}
          <div className="event-list">{detail.shotEvents.filter(e=>e.shot_id===shot.id).slice().reverse().map((e,i)=><p key={i}>{e.stage.replaceAll('_',' ')} · {e.state} · {e.message} · {time(e.created_at)}</p>)}</div>
          {calls.length?calls.map((c,i)=><p key={i}>{c.operation} · {c.provider} · {c.model} · {c.status} · attempt {c.attempt} · {value(c.duration_ms)} ms · {c.cost_usd==null?'cost unavailable':`$${c.cost_usd}`} · {time(c.created_at)}{c.error?` · ${String(c.error).slice(0,300)}`:''}</p>):<p>No provider calls recorded for this version.</p>}
        </details>
        {(shot.status==='complete'||canGenerate)&&<div className="redo">
          <input value={comments[shot.id]||''} onChange={e=>setComments({...comments,[shot.id]:e.target.value})} placeholder="Comment on this shot or describe the movement you want" aria-label={`Comment on shot ${shot.ordinal}`}/>
          {shot.status==='complete'&&<button disabled={busy||!!error||!comments[shot.id]?.trim()} onClick={()=>action(()=>post(`/shots/${shot.id}/redo`,{comment:comments[shot.id],idempotencyKey:crypto.randomUUID()}))}>Redo shot</button>}
          {canGenerate&&<button disabled={busy||!!error||!comments[shot.id]?.trim()} onClick={()=>action(()=>post(`/shots/${shot.id}/fresh-generation`,{comment:comments[shot.id],idempotencyKey:crypto.randomUUID()}))}>{shot.status==='complete'?'Try Hugging Face again':'Start a fresh generation'}</button>}
        </div>}
      </article>;
    })}
    <details className="shot-history"><summary>View workflow and provider history</summary>
      {detail.jobs.map(j=><p key={j.id}><b>{j.kind} job</b> · {j.status.replaceAll('_',' ')} · {j.attempts} run attempt(s){j.error?` · ${j.error}`:''}</p>)}
      {detail.claimsReviews?.map((review,i)=><p key={i}><b>Claims review</b> · {review.status} · {(review.tool_calls||[]).map((tool:any)=>tool.name+' '+tool.status).join(', ')} · {time(review.created_at)}</p>)}
      {detail.calls.length===0&&<p>No provider calls recorded yet.</p>}
      {detail.calls.map(c=><p key={c.call_key}><b>{c.operation.replaceAll('_',' ')}</b> · {c.provider} · {c.model} · {c.status} · attempt {c.attempt} · {value(c.duration_ms)} ms · {c.cost_usd==null?'cost unavailable':`$${c.cost_usd}`} · {time(c.created_at)}{c.error?` · ${c.error}`:''}</p>)}
    </details>
  </div>;
}
