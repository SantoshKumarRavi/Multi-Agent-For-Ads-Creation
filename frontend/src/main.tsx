import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Workflow as WorkflowIcon, Clapperboard, LayoutDashboard, Library, Wallet, LogOut, Plus, RefreshCw, Sparkles, Upload, Check, X, Play, Download, ChevronDown, AlertCircle } from 'lucide-react';
import { QuotaPanel } from './DecisionDetails';
import './style.css';

type Data = {catalogs:any[],batches:any[],reels:any[],shots:any[],jobs:any[],logs:any[],budgets:any[],providerQuotas:any[],readiness:{missing:string[],videoMissing:string[],canRender:boolean,canGenerateVideo:boolean}};
const modelRoles = [
  { id: 'planner', label: 'Planner' },
  { id: 'director', label: 'Director' },
  { id: 'budget', label: 'Budget' },
  { id: 'critic', label: 'Visual critic' },
] as const;
type Product = { id: string; source_id: string; title: string; price: string; currency: string; image_url: string; available: boolean; facts?: any };
type CreativeTemplate = { brandName: string; logoUrl: string; brandColor: string; benefitLine: string };
type Topology = Record<'batch' | 'reel', { nodes: string[]; edges: { source: string; target: string }[] }>;
const nodeLabels: Record<string,string> = {
  planner: 'Select products', director: 'Plan shots', budget: 'Allocate video budget',
  make_and_critic: 'Generate and check shots', assemble: 'Assemble reel',
};
type ModelSelection = Partial<Record<(typeof modelRoles)[number]['id'], string>>;
type ModelLibrary = {
  models: { id: string; label: string; vision: boolean; free: boolean }[];
  gatewayUnavailable: boolean;
  localMode: boolean;
  videoOptions: { id: string; label: string; paid: boolean }[];
  media: { video: string; narration: string; captions: string };
};

class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

// Shared browser API client: sends the session cookie, decodes JSON, and raises backend errors for action handlers.
async function api(url:string, init:RequestInit={}) {
  let response: Response;
  try {
    response = await fetch('/api'+url,{credentials:'include',...init,headers:{'Content-Type':'application/json',...(init.headers||{})}});
  } catch {
    throw new Error('The workspace service could not be reached. Try again shortly.');
  }
  const contentType = response.headers.get('content-type') ?? '';
  const data = contentType.includes('application/json') ? await response.json().catch(() => null) : null;
  if (!response.ok) throw new ApiError(data?.error || `The workspace service returned an error (${response.status}).`,response.status);
  if (data === null) throw new Error('The workspace service returned an unreadable response. Try again shortly.');
  return data;
}
// Convenience wrapper for JSON POST actions such as login, import, batch, review, redo, and limits.
const post=(url:string,body:unknown={})=>api(url,{method:'POST',body:JSON.stringify(body)});
// Root screen owns session, dashboard state, selected tab/catalog, and shared action/error state.
function App() {
  // Local React state mirrors the authenticated user and latest server snapshot; the DB remains the source of truth.
  const workspaceAvailable = import.meta.env.DEV || import.meta.env.VITE_WORKSPACE_ENABLED === 'true';
  const buildRegistrationAvailable = import.meta.env.DEV || import.meta.env.VITE_PUBLIC_REGISTRATION_ENABLED === 'true';
  const [serverRegistrationAvailable,setServerRegistrationAvailable]=useState(false);
  const registrationAvailable = buildRegistrationAvailable || serverRegistrationAvailable;
  const [me,setMe]=useState<any>(null),[data,setData]=useState<Data|null>(null),[tab,setTab]=useState('catalog'),[error,setError]=useState(''),[busy,setBusy]=useState(false),[authMode,setAuthMode]=useState<'login'|'register'>(buildRegistrationAvailable?'register':'login');
  const [username,setUsername]=useState(''),[password,setPassword]=useState(''),[brand,setBrand]=useState(''),[previewStage,setPreviewStage]=useState(0);
  const [catalog,setCatalog]=useState(''),[expanded,setExpanded]=useState(''),[comments,setComments]=useState<Record<string,string>>({});
  const pendingBatches = useRef(new Map<string, { key: string; models: ModelSelection; productIds?: string[]; videoModel?: string; template: CreativeTemplate }>());
  const [creativeTemplate,setCreativeTemplate]=useState<CreativeTemplate>(()=>{try{return JSON.parse(localStorage.getItem('grapes-template')||'') as CreativeTemplate;}catch{return {brandName:'Grapes',logoUrl:'',brandColor:'#657c52',benefitLine:'Shop the collection'};}});
  const [templateSaved,setTemplateSaved]=useState(false),[syncChangedIds,setSyncChangedIds]=useState<string[]>([]),[syncMessage,setSyncMessage]=useState(''),[templateProductId,setTemplateProductId]=useState(''),[editPrice,setEditPrice]=useState('');
  const [modelLibrary, setModelLibrary] = useState<ModelLibrary | null>(null);
  const [modelError, setModelError] = useState('');
  const [videoChoice, setVideoChoice] = useState('');
  const [modelQuery, setModelQuery] = useState('');
  const [selectedModels, setSelectedModels] = useState<ModelSelection>({});
  const videoModel = videoChoice || modelLibrary?.videoOptions.find(option => option.id === 'huggingface')?.id || 'photo';
  const nativeModel = modelLibrary?.models.find(model => model.id.startsWith('gemini:'));
  const hasModels = modelRoles.every(({ id }) => modelLibrary?.models.some(model =>
    model.id === (selectedModels[id] ?? nativeModel?.id) && (id !== 'critic' || model.vision)));
  const retryPending = pendingBatches.current.has(catalog);
  const [productList, setProductList] = useState<{ catalog: string; products: Product[] }>();
  const [productQuery, setProductQuery] = useState('');
  const [productIds, setProductIds] = useState<string[]>([]);
  const [productError, setProductError] = useState('');
  const [topology, setTopology] = useState<Topology>();
  const [workflowError, setWorkflowError] = useState('');
  const visibleProducts = productList?.catalog === catalog ? productList.products : [];
  const visibleProductIds = productIds.filter(id => visibleProducts.some(product => product.id === id && product.available));
  const canSelectProducts = visibleProductIds.length > 0;
  function selectedCatalogSize() { return data?.catalogs.find(item => item.id === catalog)?.product_count ?? 0; }

  async function loadModels(signal?: AbortSignal) {
    setModelError('');
    try {
      setModelLibrary(await api('/models', { signal }));
    } catch (error) {
      if (!signal?.aborted) setModelError((error as Error).message);
    }
  }
  const selectedCatalog = data?.catalogs.find(item => item.id === catalog);
  const templateProduct=visibleProducts.find(item=>item.id===(templateProductId||visibleProductIds[0]||visibleProducts[0]?.id));
  const templateValid = /^#[0-9a-fA-F]{6}$/.test(creativeTemplate.brandColor) && (!creativeTemplate.logoUrl || (()=>{try{return new URL(creativeTemplate.logoUrl).protocol==='https:';}catch{return false;}})());
  const previousBatch = data?.batches.some(batch => batch.catalog_id === catalog);
  const batchHelp = !selectedCatalog ? 'Connect a Shopify catalog CSV, or start with the built-in sample catalog.'
    : !canSelectProducts ? 'Select at least one available SKU to preview.'
    : `One reusable template will render ${visibleProductIds.length} selected SKU${visibleProductIds.length===1?'':'s'} using FFmpeg. No AI or paid media calls.`;

  useEffect(()=>{try{localStorage.setItem('grapes-template',JSON.stringify(creativeTemplate));}catch{}},[creativeTemplate]);
  useEffect(()=>{if(!me)return;const controller=new AbortController();void api('/template',{signal:controller.signal}).then(result=>{if(!controller.signal.aborted){setCreativeTemplate(result.template);setTemplateSaved(true);}}).catch(()=>{});return()=>controller.abort();},[me]);
  useEffect(()=>setEditPrice(templateProduct?String(templateProduct.price):''),[templateProduct?.id,templateProduct?.price]);

  function updateTemplate(change:Partial<CreativeTemplate>){setCreativeTemplate(current=>({...current,...change}));setTemplateSaved(false);}
  function saveTemplate(){void action(async()=>{await api('/template',{method:'PUT',body:JSON.stringify(creativeTemplate)});setTemplateSaved(true);});}

  function importCsv(file: File) {
    void action(async () => {
      if (file.size > 2_000_000) throw new Error('Choose a CSV file no larger than 2 MB.');
      const name = file.name.replace(/\.csv$/i, '').trim().slice(0, 100) || 'Product catalog';
      const imported = await post('/catalog/csv', { name, csv: await file.text() });
      setCatalog(imported.id);
      setProductIds([]);setSyncChangedIds([]);setSyncMessage('');setTemplateProductId('');
    });
  }

  function generateBatch(productSelection=visibleProductIds) {
    void action(async () => {
      const submission = pendingBatches.current.get(catalog) ?? { key: crypto.randomUUID(), models: selectedModels, productIds: productSelection, videoModel, template:creativeTemplate };
      pendingBatches.current.set(catalog, submission);
      try {
        await api('/template',{method:'PUT',body:JSON.stringify(submission.template)});setTemplateSaved(true);
        await post('/batches', { catalogId: catalog, idempotencyKey: submission.key, models: submission.models, productIds: submission.productIds, videoModel: submission.videoModel, template:submission.template });
      } catch (error) {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) pendingBatches.current.delete(catalog);
        throw error;
      }
      pendingBatches.current.delete(catalog);
      setSyncChangedIds(current=>current.filter(id=>!submission.productIds?.includes(id)));setSyncMessage('');
      setTab('reels');
    });
  }

  function syncCatalog(file:File) {
    if(!catalog) return;
    void action(async()=>{
      if(file.size>2_000_000)throw new Error('Choose a CSV file no larger than 2 MB.');
      const result=await post(`/catalog/${catalog}/sync`,{csv:await file.text()});
      setSyncChangedIds(result.changedProductIds||[]);
      setSyncMessage(result.message||'Catalog synced.');
      const products=await api(`/catalog/${catalog}/products`);
      setProductList({catalog,products});
      setProductIds((result.changedProductIds||[]).slice(0,3));
    });
  }

  // Read persisted dashboard state; optional quota refresh forces a provider snapshot update.
  async function refresh(forceQuota=false){ try { const value=await api(forceQuota?'/dashboard?refreshQuota=1':'/dashboard'); setData(value); setCatalog(old=>old||value.catalogs[0]?.id||''); } catch(e){setError((e as Error).message);} }
  // Trust the backend registration gate so hosted UI never advertises sign-up that the API will reject.
  useEffect(()=>{
    if(!workspaceAvailable||buildRegistrationAvailable)return;
    let active=true;
    api('/health').then((health:any)=>{if(active&&health.readiness?.canRegister){setServerRegistrationAvailable(true);setAuthMode('register');}}).catch(()=>{});
    return()=>{active=false;};
  },[workspaceAvailable,buildRegistrationAvailable]);
  // On first mount, restore an existing cookie session; no session means the auth form is shown.
  useEffect(()=>{ if(workspaceAvailable) api('/me').then(setMe).catch(()=>{}); },[workspaceAvailable]);
  // Once signed in, load dashboard state and poll persisted progress; clean up polling when user changes/unmounts.
  useEffect(()=>{ if(!me)return; void refresh(); const timer=setInterval(()=>void refresh(),5000); return ()=>clearInterval(timer); },[me]);
  useEffect(() => {
    if (!me || tab !== 'catalog' || !catalog) return;
    const controller = new AbortController();
    setProductError('');
    api(`/catalog/${catalog}/products`, { signal: controller.signal })
      .then(products => { if (!controller.signal.aborted) setProductList({ catalog, products }); })
      .catch(error => { if (!controller.signal.aborted) setProductError(error.message); });
    return () => controller.abort();
  }, [me, tab, catalog]);

  useEffect(() => {
    if (!me || tab !== 'workflow') return;
    const controller = new AbortController();
    setWorkflowError('');
    api('/workflow', { signal: controller.signal }).then(setTopology)
      .catch(error => { if (!controller.signal.aborted) setWorkflowError(error.message); });
    return () => controller.abort();
  }, [me, tab]);
  // Wrap UI mutations with common busy state, error display, and dashboard refresh behavior.
  async function action(fn:()=>Promise<unknown>){setError('');setBusy(true);try{await fn();await refresh();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  // Unauthenticated branch: submit login/register, then fetch the identity established by the session cookie.
  if (!me) return (
    <div className="auth-page">
      <div className="auth-brand">
        <div className="brand-mark"><Clapperboard size={20} /></div>
        <strong>grapes <span>STUDIO</span></strong>
      </div>
      <div className="auth-wrap">
        <div className="auth-intro">
          <span className="eyebrow">CATALOG TO REELS</span>
          <h1>One catalog.<br /><em>One template. Every SKU.</em></h1>
          <p>Import a catalog, apply one reusable product-video template, review each SKU, and export an approved Meta feed. No AI calls or paid media APIs.</p>
          <div className="sample-flow" aria-label="Interactive product walkthrough">
            <div className="sample-flow-head"><span>EXPLORE THE WORKFLOW</span><span>SAMPLE DATA · NO AI CALLS</span></div>
            <div className="sample-steps" role="tablist" aria-label="Walkthrough stages">
              {['Catalog', 'Template', 'Preview', 'Feed'].map((stage, index) => (
                <button key={stage} type="button" role="tab" aria-selected={previewStage === index} className={previewStage === index ? 'selected' : ''} onClick={() => setPreviewStage(index)}>
                  <b>0{index + 1}</b><strong>{stage}</strong><small>{['Upload Shopify CSV','Map fields once','Approve each SKU','Export video feed'][index]}</small>
                </button>
              ))}
            </div>
            <div className="sample-demo" role="tabpanel" aria-live="polite">
              <div className="sample-demo-heading">
                <div><span className="eyebrow">{['SAMPLE CATALOG','SAMPLE TEMPLATE','SAMPLE SKU PREVIEW','SAMPLE FEED'][previewStage]}</span><h2>{['Evergreen Skin · 12 products','Reusable product card','Daily Dew Moisturizer','Approved products'][previewStage]}</h2></div>
                <span className="sample-demo-badge">{['CSV imported','Fields mapped once','Human review','Meta-ready CSV'][previewStage]}</span>
              </div>
              {previewStage === 0 ? (
                <div className="sample-demo-list">
                  <div><span className="sample-swatch swatch-one" /><strong>Daily Dew Moisturizer</strong><small>$26</small></div>
                  <div><span className="sample-swatch swatch-two" /><strong>Cloud Cleanser</strong><small>$18</small></div>
                  <div><span className="sample-swatch swatch-three" /><strong>Sun Veil SPF 30</strong><small>$24</small></div>
                  <p>Choose available SKUs; sold-out products stay out of the feed.</p>
                </div>
              ) : previewStage === 1 ? (
                <div className="sample-demo-list"><div><span className="sample-swatch swatch-one"/><strong>Brand colour + logo</strong><small>Saved once</small></div><div><span className="sample-swatch swatch-two"/><strong>Image · title · price</strong><small>Mapped per SKU</small></div><div><span className="sample-swatch swatch-three"/><strong>Compare-at discount</strong><small>When supplied</small></div><p>One fixed layout previews any product before rendering.</p></div>
              ) : (
                <div className="sample-review-list">
                  {previewStage===2?<><video className="sample-video" controls preload="none" poster="/sample-reel-poster.png" aria-label="Silent illustrative sample reel"><source src="/sample-reel.mp4" type="video/mp4" />Your browser does not support the sample video.</video><p className="sample-video-caption">12-second silent local render; synthetic catalog; no AI calls</p><a className="sample-download" href="/sample-reel.mp4" download="grapes-sample-reel.mp4"><Download size={13} /> Download sample reel</a><p><Check size={15} /> Approve each product video before export</p></>:<><div className="feed-preview"><b>id,title,price,availability,image_link,video[0].url</b><span>SKU-01,Daily Dew Moisturizer,26.00 USD,in stock,…,https://…</span><span>Only approved videos are included.</span></div><p><Check size={15} /> Stable public video links</p><p><Check size={15} /> Upload the CSV to your existing catalog</p></>}
                </div>
              )}
            </div>
            <p className="sample-note">{workspaceAvailable?'The public video above is a synthetic example. Create a workspace to import the sample catalog or your own Shopify CSV and run the actual preview, approval, and feed workflow. Product videos use FFmpeg; no AI or paid media APIs are called.':'The video above is a synthetic example. The catalog-template workspace will open after the hosted backend release is verified.'}</p>
          </div>
        </div>
        {workspaceAvailable ? (
          <form className="auth-card" onSubmit={event => { event.preventDefault(); void action(async () => { await post('/' + authMode, authMode === 'register' ? { username, password, brand } : { username, password }); setMe(await api('/me')); }); }}>
            <div className="card-top"><h2>{authMode === 'login' ? 'Welcome back' : 'Start free'}</h2><p>{authMode === 'login' ? 'Sign in to your brand workspace.' : 'Create a private workspace. No card, AI credits, or paid API calls.'}</p></div>
            {authMode === 'register' && <label>Brand name<input value={brand} onChange={event => setBrand(event.target.value)} placeholder="Your brand" required /></label>}
            <label>Username<input value={username} onChange={event => setUsername(event.target.value)} placeholder="Enter username" required /></label>
            <label>Password<input type="password" value={password} onChange={event => setPassword(event.target.value)} placeholder="At least 8 characters" minLength={8} required /></label>
            {error && <div className="error">{error}</div>}
            <button className="primary full" disabled={busy}>{authMode === 'login' ? 'Sign in' : 'Create free workspace'}</button>
            {registrationAvailable && <button type="button" className="link" onClick={() => { setError(''); setAuthMode(authMode === 'login' ? 'register' : 'login'); }}>{authMode === 'login' ? 'New here? Create an account' : 'Already have an account? Sign in'}</button>}
          </form>
        ) : (
          <div className="auth-card service-paused">
            <div className="card-top"><span className="service-paused-label">HOSTED WORKSPACE</span><h2>Sign-in is temporarily unavailable</h2><p>The interactive workspace is being prepared. The product walkthrough and sample video remain available here.</p></div>
            <a className="service-contact" href="https://x.com/Santhoshbuilds">Follow @Santhoshbuilds for updates <span aria-hidden="true">↗</span></a>
            <a className="service-contact" href="https://docs.google.com/forms/d/e/1FAIpQLScFRTf5wyGeaAhcOBgK0i9MADsjpLet-8CWXKQICCIdGrYfag/viewform" target="_blank" rel="noreferrer">Share anonymous product feedback <span aria-hidden="true">↗</span></a>
          </div>
        )}
      </div>
      <div className="auth-footer">A small studio for big ideas <span>✳</span></div>
    </div>
  );
  const reels=(data?.reels||[]).map(r=>({...r,refreshToken:`${r.status}:${r.review_status}:${r.asset_id}:${(data?.shots||[]).filter(s=>s.reel_id===r.id).map(s=>`${s.id}:${s.status}:${s.asset_id}:${s.progress?.updated_at||''}`).join(',')}`})), shots=data?.shots||[], complete=reels.filter(r=>r.status==='complete').length, genuine=reels.filter(r=>r.status==='complete'&&shots.some(s=>s.reel_id===r.id&&s.actual_mode==='video')).length, approvedCount=reels.filter(r=>r.review_status==='approved'&&r.status==='complete'&&r.available!==false).length;
  return <div className="app"><aside className="sidebar"><div className="brand"><div className="brand-mark"><Clapperboard size={19}/></div><div><strong>grapes</strong><small>CATALOG VIDEO</small></div></div><div className="workspace"><span className="avatar">{me.brand[0]?.toUpperCase()}</span><div><strong>{me.brand}</strong><small>Brand workspace</small></div><ChevronDown size={16}/></div><div className="nav-label">VIDEO WORKFLOW</div><nav><button className={tab==='catalog'?'active':''} onClick={()=>setTab('catalog')}><Library size={18}/> 1 · Catalog</button><button className={tab==='template'?'active':''} onClick={()=>setTab('template')}><Sparkles size={18}/> 2 · Template</button><button className={tab==='reels'?'active':''} onClick={()=>setTab('reels')}><Clapperboard size={18}/> 3 · Preview &amp; publish <span>{reels.length}</span></button></nav><div className="side-bottom"><div className="side-note"><Sparkles size={19}/><strong>One template. Every SKU.</strong><p>Review before adding videos to your feed.</p></div><button onClick={()=>void action(async()=>{await post('/logout');setMe(null);setData(null);setCatalog('');setProductList(undefined);setProductIds([]);setProductQuery('');pendingBatches.current.clear();setSelectedModels({});setModelLibrary(null);setModelQuery('');setVideoChoice('');})}><LogOut size={17}/> Sign out</button></div></aside>
  <main><header><div className="breadcrumbs">Catalog video <span>/</span> {tab==='catalog'?'1 · Connect catalog':tab==='template'?'2 · Build template':'3 · Preview & publish'}</div><div className="header-right"><span className="live"><i/> {me.localMode?'LOCAL · NO AI CALLS':'HOSTED · NO AI CALLS'}</span><div className="user-avatar">{me.username[0]?.toUpperCase()}</div></div></header><div className="content">
  {error&&<div className="error banner"><AlertCircle size={17}/> {error}<button onClick={()=>setError('')}>×</button></div>}
  {tab==='overview'&&<><div className="heading"><div><div className="eyebrow">YOUR CREATIVE WORKSPACE</div><h1>Let’s make something <em>move.</em></h1><p>From product catalog to short-form stories, all in one place.</p></div><button className="primary" onClick={()=>setTab('catalog')}><Plus size={17}/> New batch</button></div>
  {me.localMode&&<div className="sample-note" role="status"><strong>Local mode · no provider calls.</strong> Reels use source-photo motion and silent catalog text overlays. This workspace stays on this machine.</div>}
  <div className="hero"><div><div className="hero-label"><Sparkles size={15}/> {me.localMode?'LOCAL PHOTO WORKFLOW':'YOUR AI CREATIVE TEAM'}</div><h2>From product photo<br/>to <i>review-ready reel.</i></h2><p>{me.localMode?'Import a catalog, create a deterministic storyboard, then review the silent photo-motion export.':'Import your catalog, let your agents plan the story, then review the final cut.'}</p><button onClick={()=>setTab('catalog')}>Get started <span>↗</span></button></div><div className="hero-art"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="art-card art-back"><span>THE PLAN</span><i/><i/><i/></div><div className="art-card art-front"><div className="play-icon"><Play fill="currentColor" size={20}/></div><span>YOUR NEXT REEL</span><div className="wave">▂ ▃ ▅ ▃ ▇ ▄ ▆ ▃ ▅ ▂</div></div><div className="spark spark-one">✳</div><div className="spark spark-two">✦</div></div></div>
  <div className="section-heading"><div><h2>Studio at a glance</h2><p>Everything happening in your workspace.</p></div><span className="subtle">Updates automatically</span></div><div className="stats"><Stat label="CATALOGS" value={data?.catalogs.length||0} hint="Imported collections" icon={<Library/>}/><Stat label="REELS CREATED" value={complete} hint="Ready for your review" icon={<Clapperboard/>}/><Stat label="GENUINE VIDEO" value={genuine} hint="Reels with a generated shot" icon={<Sparkles/>}/><Stat label="IN PROGRESS" value={reels.filter(r=>!['complete','needs_person'].includes(r.status)).length} hint="Products in the pipeline" icon={<RefreshCw/>}/></div>
  <div className="section-heading"><div><h2>Recent reels</h2><p>Follow each product from plan to final cut.</p></div><button className="text-button" onClick={()=>setTab('reels')}>View all reels</button></div>{reels.length?<ReelList reels={reels.slice(0,3)} shots={shots} expanded={expanded} setExpanded={setExpanded} comments={comments} setComments={setComments} action={action} busy={busy}/>:<div className="empty"><div className="empty-icon"><Clapperboard/></div><h3>Your first reel starts here</h3><p>Import a catalog and we’ll help you turn products into stories.</p><button className="outline" onClick={()=>setTab('catalog')}>Import a catalog</button></div>}
  </>}
  {tab==='quota'&&<><div className="heading"><div><div className="eyebrow">USAGE &amp; LIMITS</div><h1>Budget &amp; <em>provider quota.</em></h1><p>See provider usage and the video limits configured for this workspace.</p></div></div><QuotaPanel budgets={data?.budgets||[]} quotas={data?.providerQuotas||[]} refresh={()=>void refresh(true)} canManageBudget={!!me.canManageBudget} saveLimits={async(scope,seconds,credits)=>{await post('/budget/limits',{scope,seconds,credits});await refresh();}}/></>}
  {tab === 'catalog' && <>
    <div className="heading">
      <div><div className="eyebrow">STEP 1 · CONNECT CATALOG</div><h1>Choose your <em>products.</em></h1>
      <p>Upload a Shopify CSV, select available SKUs, then apply one reusable video template.</p></div>
    </div>
    <div className="import-grid">
      <div className="panel">
        <div className="panel-icon"><Library /></div>
        <h2>Try a sample catalog</h2>
        <p>Explore the SKU flow with sample products before importing your Shopify export.</p>
        <button className="primary" disabled={busy} onClick={() => void action(async () => {
          const imported = await post('/catalog/mock');
          setCatalog(imported.id);
        })}><Plus size={17} /> Import demo catalog</button>
      </div>
      <div className="panel">
        <div className="panel-icon pale"><Upload /></div>
        <h2>Connect Shopify catalog</h2>
        <p id="csv-help">Upload a Shopify product CSV, or a CSV with title, price, and image_url. Keep an existing Meta item ID in an id or Catalog ID column so feed rows match the catalog. Product images must use HTTPS.</p>
        <input type="file" accept=".csv,text/csv" aria-label="Choose product catalog CSV"
          aria-describedby="csv-help" disabled={busy} onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) importCsv(file);
          }} />
      </div>
    </div>
    <div className="section-heading"><h2>Your catalogs</h2></div>
    {!data?.catalogs.length ? <div className="empty"><h3>No catalogs yet</h3><p>Import a catalog to start.</p></div>
      : <div className="catalog-list">
        {data.catalogs.map(item => <label className={`catalog-row ${catalog === item.id ? 'selected' : ''}`} key={item.id}>
          <div className="catalog-icon"><Library /></div>
          <div><strong>{item.name}</strong><p>{item.product_count} products</p></div>
          <input aria-label={`Select ${item.name}`} type="radio" name="catalog" checked={catalog === item.id}
            disabled={busy} onChange={() => { setCatalog(item.id); setProductIds([]); setProductQuery(''); setSyncChangedIds([]);setSyncMessage('');setTemplateProductId(''); }} />
        </label>)}
        <section className="panel model-picker" aria-label="Choose products">
          <h2>Choose products</h2>
      <p>Choose the SKUs that should use this template. Each selected SKU gets its own preview video.</p>
          <label>Find a product
            <input type="search" value={productQuery} onChange={event => setProductQuery(event.target.value)} />
          </label>
          {productError && <p role="alert">{productError}</p>}
          {!productError && productList?.catalog !== catalog && <p role="status">Loading products…</p>}
          <div className="product-grid">
            {visibleProducts.filter(product => product.title.toLowerCase().includes(productQuery.trim().toLowerCase())).map(product => {
              const checked = visibleProductIds.includes(product.id);
              return <label key={product.id} className={checked ? 'product-card selected' : 'product-card'}>
                <img src={product.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" />
                <span><strong>{product.title}</strong><small>{product.currency} {product.price}</small></span>
                <input type="checkbox" checked={checked} disabled={busy || retryPending || !product.available || (!checked && visibleProductIds.length >= 3)}
                  onChange={() => setProductIds(checked ? visibleProductIds.filter(id => id !== product.id) : [...visibleProductIds, product.id])} />
                {!product.available&&<small>Unavailable · excluded from feed</small>}
              </label>;
            })}
          </div>
          <p aria-live="polite">{visibleProductIds.length} of 3 selected · {visibleProducts.filter(product=>product.available).length} available</p>
          <label className="sync-upload">Refresh catalog CSV (re-render changed SKUs only)
            <input type="file" accept=".csv,text/csv" disabled={busy||!catalog} onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)syncCatalog(file);}} />
          </label>
          {syncMessage&&<p role="status">{syncMessage}</p>}
          {!!syncChangedIds.length&&<button className="outline" disabled={busy} onClick={()=>generateBatch(syncChangedIds.slice(0,3))}>Render next {Math.min(3,syncChangedIds.length)} changed SKU{Math.min(3,syncChangedIds.length)===1?'':'s'}{syncChangedIds.length>3?` · ${syncChangedIds.length-3} remain`:''}</button>}
        </section>
        <div className="catalog-actions">
          <p id="batch-help">{batchHelp}</p>
          <button className="primary" aria-describedby="batch-help"
            disabled={busy || !selectedCatalog || !canSelectProducts}
            onClick={()=>setTab('template')}><Sparkles size={16} /> Continue to template</button>
        </div>
      </div>}
  </>}
  {tab==='template'&&<>
    <div className="heading"><div><div className="eyebrow">ONE REUSABLE TEMPLATE</div><h1>Build your <em>catalog video.</em></h1><p>Product image, title, price and compare-at discount come from each SKU. Your brand settings stay the same for every video.</p></div></div>
    <div className="template-layout">
      <section className="panel template-fields">
        <h2>Template settings</h2>
        <label>Brand name<input value={creativeTemplate.brandName} maxLength={80} onChange={event=>updateTemplate({brandName:event.target.value})} /></label>
        <label>Logo image URL <input type="url" value={creativeTemplate.logoUrl} placeholder="https://your-store.com/logo.png" onChange={event=>updateTemplate({logoUrl:event.target.value})} /></label>
        <label>Brand colour <span className="color-input"><input type="color" value={/^#[0-9a-fA-F]{6}$/.test(creativeTemplate.brandColor)?creativeTemplate.brandColor:'#657c52'} onChange={event=>updateTemplate({brandColor:event.target.value})}/><input value={creativeTemplate.brandColor} maxLength={7} onChange={event=>{if(/^#[0-9a-fA-F]{0,6}$/.test(event.target.value))updateTemplate({brandColor:event.target.value});}}/></span></label>
        <label>Benefit line<input value={creativeTemplate.benefitLine} maxLength={100} onChange={event=>updateTemplate({benefitLine:event.target.value})} placeholder="Free shipping over $50" /></label>
        <p className="subtle">One template only. No generated scripts, avatars, voices, or model settings. A supplied logo URL is fetched only by the local renderer over public HTTPS.</p>
        {!templateValid&&<p role="alert">Use a six-digit brand colour and an optional public HTTPS logo URL.</p>}
        <div className="template-buttons"><button className="outline" disabled={busy||!templateValid||templateSaved} onClick={saveTemplate}>{templateSaved?'Template saved':'Save template'}</button><button className="primary" disabled={busy||!visibleProductIds.length||!templateValid} onClick={()=>generateBatch()}>Render {visibleProductIds.length} selected SKU{visibleProductIds.length===1?'':'s'}</button></div>
      </section>
      <section className="panel template-preview">
        <h2>Preview any product</h2>
        {templateProduct? <>
          <label>Choose a SKU<select value={templateProduct.id} onChange={event=>setTemplateProductId(event.target.value)}>
            {visibleProducts.filter(product=>product.available).map(product=><option key={product.id} value={product.id}>{product.title}</option>)}
          </select></label>
          <div className="template-price-editor"><label>Catalog price<input type="number" min="0" step="0.01" value={editPrice} onChange={event=>setEditPrice(event.target.value)}/></label><button className="outline" disabled={busy||!editPrice.trim()||Number(editPrice)===Number(templateProduct.price)||!Number.isFinite(Number(editPrice))} onClick={()=>void action(async()=>{await api(`/products/${templateProduct.id}`,{method:'PATCH',body:JSON.stringify({price:Number(editPrice)})});const products=await api(`/catalog/${catalog}/products`);setProductList({catalog,products});setProductIds([templateProduct.id]);setSyncChangedIds(current=>[...new Set([...current,templateProduct.id])]);setSyncMessage('Price saved. Re-render this SKU to refresh its video.');})}>Save price</button></div>
          {(()=>{const product=templateProduct;const compare=Number(product.facts?.compare_at_price);const price=Number(editPrice||product.price);const discount=compare>price?`${Math.round((compare-price)/compare*100)}% OFF`:'';return <div className="template-canvas" style={{'--template-color':creativeTemplate.brandColor} as React.CSSProperties}>
            <img src={product.image_url} alt="" referrerPolicy="no-referrer"/><div className="template-card"><small>{creativeTemplate.brandName}</small><strong>{product.title}</strong><span>{product.currency} {price.toFixed(2)} {discount&&<em>{discount}</em>}</span><small>{creativeTemplate.benefitLine}</small></div>{creativeTemplate.logoUrl&&<img className="template-logo" src={creativeTemplate.logoUrl} alt="Brand logo preview"/>}
          </div>})()}
          <p className="subtle">This preview is a layout mock. Rendering uses the current product photo and catalog price, compare-at price, brand name, colour, logo and benefit line.</p>
        </>:<p>Import a catalog and select one or more products first.</p>}
      </section>
    </div>
  </>}
  {tab === 'workflow' && <>
    <div className="heading"><div><h1>Workflow</h1><p>See how a catalog becomes a reviewable reel.</p></div></div>
    {workflowError && <p role="alert">{workflowError}</p>}
    {!topology && !workflowError && <p role="status">Loading the workflow…</p>}
    {topology && (['batch', 'reel'] as const).map(key => <section className="panel workflow-panel" key={key}>
      <h2>{key === 'batch' ? 'Batch preparation' : 'Reel production'}</h2>
      <ol className="workflow-track">
        {(() => {
          const ordered: string[] = [];
          let node = '__start__';
          for (let step = 0; step < topology[key].nodes.length; step++) {
            const next = topology[key].edges.find(edge => edge.source === node)?.target;
            if (!next || next === '__end__' || ordered.includes(next)) break;
            ordered.push(next);
            node = next;
          }
          return ordered.map(id => <li key={id}>{nodeLabels[id] ?? id}</li>);
        })()}
      </ol>
    </section>)}
    <section className="panel workflow-panel">
      <h2>Latest shot activity</h2>
      <div className="activity">
        {(data?.shots ?? []).filter(shot => shot.progress).sort((a,b) =>
          String(b.progress.updated_at).localeCompare(String(a.progress.updated_at))).slice(0,8).map(shot =>
          <div key={shot.id}><span className={`status ${shot.progress.state}`}>{shot.progress.stage.replaceAll('_',' ')}</span>
            <strong>{reels.find(reel => reel.id === shot.reel_id)?.title ?? 'Reel'} · Shot {shot.ordinal}</strong>
            <span>{shot.progress.message}</span></div>)}
      </div>
      {!data?.shots.some(shot => shot.progress) && <p>Start a batch to see live shot progress.</p>}
    </section>
  </>}
  {tab==='reels'&&<><div className="heading"><div><div className="eyebrow">SKU REVIEW</div><h1>Preview and <em>approve.</em></h1><p>Review each product video before it enters your supplementary catalog feed.</p></div><button className="primary feed-export" disabled={!approvedCount} onClick={()=>window.location.assign('/api/feed.csv')}><Download size={16}/> Export approved feed ({approvedCount})</button></div><div className="summary-strip"><span><strong>{complete}</strong> finished SKU videos</span><span><strong>{approvedCount}</strong> approved for feed</span><span><strong>{reels.filter(r=>r.status==='needs_person').length}</strong> need attention</span></div><p className="feed-note">The CSV uses Meta's product video field. {me.localMode?'Local feed links point to this machine and are for preview only; Meta cannot fetch them until the API and media are hosted publicly.':'Hosted approved-video links work without a workspace login.'} Re-export after approvals or catalog changes; new exports replace prior video-link tokens for the same assets.</p>{reels.length?<ReelList reels={reels} shots={shots} expanded={expanded} setExpanded={setExpanded} comments={comments} setComments={setComments} action={action} busy={busy}/>:<div className="empty"><div className="empty-icon"><Clapperboard/></div><h3>No SKU previews yet</h3><p>Connect a catalog and render selected products with your saved template.</p><button className="outline" onClick={()=>setTab('catalog')}>Go to catalog</button></div>}</>}
  </div></main></div>;
}
// Presentational metric tile used by the overview dashboard.
function Stat({label,value,hint,icon}:{label:string,value:any,hint:string,icon:React.ReactNode}){return <div className="stat"><div className="stat-top"><span>{label}</span><div>{icon}</div></div><strong>{value}</strong><p>{hint}</p></div>}
// Reusable reel accordion; finished items expose video playback, download, approval, and shot-level details.
function ReelList({reels,expanded,setExpanded,action,busy}:any){return <div className="reels">{reels.map((r:any)=><article className="reel" key={r.id}><button type="button" className="reel-head reel-toggle" aria-expanded={expanded===r.id} onClick={()=>setExpanded(expanded===r.id?'':r.id)}><img src={r.image_url} alt=""/><div className="reel-title"><span className="eyebrow">SKU · {r.selection?.score??String(r.rank).padStart(2,'0')}</span><h3>{r.title}</h3><p>{r.currency} {r.price} · {r.available===false?'Unavailable':'Available'}</p></div><span className={`status ${r.status}`}>{r.status.replaceAll('_',' ')}</span><ChevronDown className={expanded===r.id?'turned':''} size={19}/></button>{expanded===r.id&&<div className="reel-details">{r.error&&<div className="error">{r.error}</div>}{r.asset_id?<div className="sku-preview"><video controls preload="metadata" src={`/api/assets/${r.asset_id}`} aria-label={`${r.title} product video`}/><div className="sku-actions"><a className="outline download" href={`/api/assets/${r.asset_id}`} download><Download size={15}/> Download MP4</a><div className="review-buttons"><button disabled={busy||r.available===false} onClick={()=>void action(()=>post(`/reels/${r.id}/review`,{action:'approved'}))}><Check size={15}/> Approve for feed</button><button disabled={busy} onClick={()=>{const comment=window.prompt('Reason for rejection');if(comment)void action(()=>post(`/reels/${r.id}/review`,{action:'rejected',comment}));}}><X size={15}/> Reject</button></div><p className="subtle">Review: {r.review_status}{r.available===false?' · unavailable and excluded from feed':''}</p></div></div>:<div className="preview-empty"><Clapperboard/><p>Product video appears when rendering is complete.</p></div>}</div>}</article>)}</div>}

createRoot(document.getElementById('root')!).render(<App/>);
