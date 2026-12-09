import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Workflow as WorkflowIcon, Clapperboard, LayoutDashboard, Library, Wallet, LogOut, Plus, RefreshCw, Sparkles, Upload, Check, X, Play, Download, ChevronDown, AlertCircle } from 'lucide-react';
import { DecisionDetails, QuotaPanel } from './DecisionDetails';
import { reelFailure } from './reel-failure';
import './style.css';

type Data = {catalogs:any[],batches:any[],reels:any[],shots:any[],jobs:any[],logs:any[],budgets:any[],providerQuotas:any[],readiness:{missing:string[],videoMissing:string[],canRender:boolean,canGenerateVideo:boolean}};
const modelRoles = [
  { id: 'planner', label: 'Planner' },
  { id: 'director', label: 'Director' },
  { id: 'budget', label: 'Budget' },
  { id: 'critic', label: 'Visual critic' },
] as const;
type Product = { id: string; title: string; price: string; currency: string; image_url: string };
type Topology = Record<'batch' | 'reel', { nodes: string[]; edges: { source: string; target: string }[] }>;
const nodeLabels: Record<string,string> = {
  planner: 'Select products', director: 'Plan shots', budget: 'Allocate video budget',
  make_and_critic: 'Generate and check shots', assemble: 'Assemble reel',
};
type ModelSelection = Partial<Record<(typeof modelRoles)[number]['id'], string>>;
type ModelLibrary = {
  models: { id: string; label: string; vision: boolean; free: boolean }[];
  gatewayUnavailable: boolean;
  videoOptions: { id: string; label: string; paid: boolean }[];
  media: { video: string; narration: string; captions: string };
};

class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

// Shared browser API client: sends the session cookie, decodes JSON, and raises backend errors for action handlers.
async function api(url:string, init:RequestInit={}) { const r=await fetch('/api'+url,{credentials:'include',...init,headers:{'Content-Type':'application/json',...(init.headers||{})}}); const data=await r.json(); if(!r.ok) throw new ApiError(data.error||'Request failed',r.status); return data; }
// Convenience wrapper for JSON POST actions such as login, import, batch, review, redo, and limits.
const post=(url:string,body:unknown={})=>api(url,{method:'POST',body:JSON.stringify(body)});
// Root screen owns session, dashboard state, selected tab/catalog, and shared action/error state.
function App() {
  // Local React state mirrors the authenticated user and latest server snapshot; the DB remains the source of truth.
  const [me,setMe]=useState<any>(null),[data,setData]=useState<Data|null>(null),[tab,setTab]=useState('overview'),[error,setError]=useState(''),[busy,setBusy]=useState(false),[authMode,setAuthMode]=useState<'login'|'register'>('login');
  const [username,setUsername]=useState(''),[password,setPassword]=useState(''),[brand,setBrand]=useState('');
  const [catalog,setCatalog]=useState(''),[expanded,setExpanded]=useState(''),[comments,setComments]=useState<Record<string,string>>({});
  const pendingBatches = useRef(new Map<string, { key: string; models: ModelSelection; productIds?: string[]; videoModel?: string }>());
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
  const [storePlatform, setStorePlatform] = useState<'shopify' | 'woocommerce'>('shopify');
  const [topology, setTopology] = useState<Topology>();
  const [workflowError, setWorkflowError] = useState('');
  const visibleProducts = productList?.catalog === catalog ? productList.products : [];
  const visibleProductIds = productIds.filter(id => visibleProducts.some(product => product.id === id));
  const canSelectProducts = visibleProductIds.length > 0 || (selectedCatalogSize() >= 5);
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
  const previousBatch = data?.batches.some(batch => batch.catalog_id === catalog);
  const batchHelp = !selectedCatalog ? 'Choose a catalog to continue.'
    : !canSelectProducts ? 'Select a product to make your first reel.'
    : !data?.readiness.canRender ? 'Video generation is currently unavailable.'
    : visibleProductIds.length ? `Generate one reel per selected product (${visibleProductIds.length}).` : 'The planner will choose five products.';

  function importCsv(file: File) {
    void action(async () => {
      if (file.size > 2_000_000) throw new Error('Choose a CSV file no larger than 2 MB.');
      const name = file.name.replace(/\.csv$/i, '').trim().slice(0, 100) || 'Product catalog';
      const imported = await post('/catalog/csv', { name, csv: await file.text() });
      setCatalog(imported.id);
    });
  }

  function generateBatch() {
    void action(async () => {
      const submission = pendingBatches.current.get(catalog) ?? { key: crypto.randomUUID(), models: selectedModels, productIds: visibleProductIds.length ? visibleProductIds : undefined, videoModel };
      pendingBatches.current.set(catalog, submission);
      try {
        await post('/batches', { catalogId: catalog, idempotencyKey: submission.key, models: submission.models, productIds: submission.productIds, videoModel: submission.videoModel });
      } catch (error) {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) pendingBatches.current.delete(catalog);
        throw error;
      }
      pendingBatches.current.delete(catalog);
      setTab('reels');
    });
  }

  // Read persisted dashboard state; optional quota refresh forces a provider snapshot update.
  async function refresh(forceQuota=false){ try { const value=await api(forceQuota?'/dashboard?refreshQuota=1':'/dashboard'); setData(value); setCatalog(old=>old||value.catalogs[0]?.id||''); } catch(e){setError((e as Error).message);} }
  // On first mount, restore an existing cookie session; no session means the auth form is shown.
  useEffect(()=>{ api('/me').then(setMe).catch(()=>{}); },[]);
  // Once signed in, load dashboard state and poll persisted progress; clean up polling when user changes/unmounts.
  useEffect(()=>{ if(!me)return; void refresh(); const timer=setInterval(()=>void refresh(),5000); return ()=>clearInterval(timer); },[me]);
  useEffect(() => {
    if (!me || tab !== 'catalog') return;
    const controller = new AbortController();
    void loadModels(controller.signal);
    return () => controller.abort();
  }, [me, tab]);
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
  if(!me) return <div className="auth-page"><div className="auth-brand"><div className="brand-mark"><Clapperboard size={20}/></div><strong>grapes <span>STUDIO</span></strong></div><div className="auth-wrap"><div><span className="eyebrow">CATALOG TO REELS</span><h1>Good products.<br/><em>Better stories.</em></h1><p>Turn your catalog into short, review-ready videos with a little help from your creative agents.</p></div><form className="auth-card" onSubmit={e=>{e.preventDefault();void action(async()=>{await post('/'+authMode,authMode==='register'?{username,password,brand}:{username,password});setMe(await api('/me'));});}}><div className="card-top"><h2>{authMode==='login'?'Welcome back':'Create your workspace'}</h2><p>{authMode==='login'?'Sign in to your brand workspace.':'Every account gets its own private brand.'}</p></div>{authMode==='register'&&<label>Brand name<input value={brand} onChange={e=>setBrand(e.target.value)} placeholder="Your brand" required/></label>}<label>Username<input value={username} onChange={e=>setUsername(e.target.value)} placeholder="Enter username" required/></label><label>Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="At least 8 characters" minLength={8} required/></label>{error&&<div className="error">{error}</div>}<button className="primary full" disabled={busy}>{authMode==='login'?'Sign in':'Create workspace'}</button><button type="button" className="link" onClick={()=>{setError('');setAuthMode(authMode==='login'?'register':'login');}}>{authMode==='login'?'New here? Create an account':'Already have an account? Sign in'}</button></form></div><div className="auth-footer">A small studio for big ideas <span>✳</span></div></div>;
  const reels=(data?.reels||[]).map(r=>({...r,refreshToken:`${r.status}:${r.review_status}:${r.asset_id}:${r.error||''}:${(data?.jobs||[]).filter(j=>j.reel_id===r.id).map(j=>j.id+':'+j.status+':'+j.attempts).join(',')}:${(data?.logs||[]).filter(c=>c.reel_id===r.id||(c.batch_id===r.batch_id&&c.operation==='planner')).map(c=>`${c.created_at}:${c.status}`).join(',')}:${(data?.shots||[]).filter(s=>s.reel_id===r.id).map(s=>`${s.id}:${s.status}:${s.asset_id}:${s.decision?.mode||''}:${s.progress?.updated_at||''}`).join(',')}`})), shots=data?.shots||[], complete=reels.filter(r=>r.status==='complete').length, genuine=reels.filter(r=>r.status==='complete'&&shots.some(s=>s.reel_id===r.id&&s.actual_mode==='video')).length;
  return <div className="app"><aside className="sidebar"><div className="brand"><div className="brand-mark"><Clapperboard size={19}/></div><div><strong>grapes</strong><small>CREATIVE STUDIO</small></div></div><div className="workspace"><span className="avatar">{me.brand[0]?.toUpperCase()}</span><div><strong>{me.brand}</strong><small>Brand workspace</small></div><ChevronDown size={16}/></div><div className="nav-label">WORKSPACE</div><nav><button className={tab==='overview'?'active':''} onClick={()=>setTab('overview')}><LayoutDashboard size={18}/> Overview</button><button className={tab==='catalog'?'active':''} onClick={()=>setTab('catalog')}><Library size={18}/> Catalog</button><button className={tab==='reels'?'active':''} onClick={()=>setTab('reels')}><Clapperboard size={18}/> Reels <span>{reels.length}</span></button><button className={tab==='workflow'?'active':''} onClick={()=>setTab('workflow')}><WorkflowIcon size={18}/> Workflow</button><button className={tab==='quota'?'active':''} onClick={()=>setTab('quota')}><Wallet size={18}/> Budget &amp; quota</button></nav><div className="side-bottom"><div className="side-note"><Sparkles size={19}/><strong>Made for motion.</strong><p>Your creative team, ready when you are.</p></div><button onClick={()=>void action(async()=>{await post('/logout');setMe(null);setData(null);setCatalog('');setProductList(undefined);setProductIds([]);setProductQuery('');pendingBatches.current.clear();setSelectedModels({});setModelLibrary(null);setModelQuery('');setVideoChoice('');})}><LogOut size={17}/> Sign out</button></div></aside>
  <main><header><div className="breadcrumbs">Workspace <span>/</span> {tab==='overview'?'Overview':tab==='catalog'?'Catalog':tab==='quota'?'Budget & quota':tab==='workflow'?'Workflow':'Reels'}</div><div className="header-right"><span className="live"><i/> LIVE WORKSPACE</span><div className="user-avatar">{me.username[0]?.toUpperCase()}</div></div></header><div className="content">
  {error&&<div className="error banner"><AlertCircle size={17}/> {error}<button onClick={()=>setError('')}>×</button></div>}
  {tab==='overview'&&<><div className="heading"><div><div className="eyebrow">YOUR CREATIVE WORKSPACE</div><h1>Let’s make something <em>move.</em></h1><p>From product catalog to short-form stories, all in one place.</p></div><button className="primary" onClick={()=>setTab('catalog')}><Plus size={17}/> New batch</button></div>
  <div className="hero"><div><div className="hero-label"><Sparkles size={15}/> YOUR AI CREATIVE TEAM</div><h2>From product photo<br/>to <i>scroll-stopping reel.</i></h2><p>Import your catalog, let your agents plan the story, then review the final cut.</p><button onClick={()=>setTab('catalog')}>Get started <span>↗</span></button></div><div className="hero-art"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="art-card art-back"><span>THE PLAN</span><i/><i/><i/></div><div className="art-card art-front"><div className="play-icon"><Play fill="currentColor" size={20}/></div><span>YOUR NEXT REEL</span><div className="wave">▂ ▃ ▅ ▃ ▇ ▄ ▆ ▃ ▅ ▂</div></div><div className="spark spark-one">✳</div><div className="spark spark-two">✦</div></div></div>
  <div className="section-heading"><div><h2>Studio at a glance</h2><p>Everything happening in your workspace.</p></div><span className="subtle">Updates automatically</span></div><div className="stats"><Stat label="CATALOGS" value={data?.catalogs.length||0} hint="Imported collections" icon={<Library/>}/><Stat label="REELS CREATED" value={complete} hint="Ready for your review" icon={<Clapperboard/>}/><Stat label="GENUINE VIDEO" value={genuine} hint="Reels with a generated shot" icon={<Sparkles/>}/><Stat label="IN PROGRESS" value={reels.filter(r=>!['complete','needs_person'].includes(r.status)).length} hint="Products in the pipeline" icon={<RefreshCw/>}/></div>
  <div className="section-heading"><div><h2>Recent reels</h2><p>Follow each product from plan to final cut.</p></div><button className="text-button" onClick={()=>setTab('reels')}>View all reels</button></div>{reels.length?<ReelList reels={reels.slice(0,3)} shots={shots} expanded={expanded} setExpanded={setExpanded} comments={comments} setComments={setComments} action={action} busy={busy}/>:<div className="empty"><div className="empty-icon"><Clapperboard/></div><h3>Your first reel starts here</h3><p>Import a catalog and we’ll help you turn products into stories.</p><button className="outline" onClick={()=>setTab('catalog')}>Import a catalog</button></div>}
  </>}
  {tab==='quota'&&<><div className="heading"><div><div className="eyebrow">USAGE &amp; LIMITS</div><h1>Budget &amp; <em>provider quota.</em></h1><p>See provider usage and the video limits configured for this workspace.</p></div></div><QuotaPanel budgets={data?.budgets||[]} quotas={data?.providerQuotas||[]} refresh={()=>void refresh(true)} canManageBudget={!!me.canManageBudget} saveLimits={async(scope,seconds,credits)=>{await post('/budget/limits',{scope,seconds,credits});await refresh();}}/></>}
  {tab === 'catalog' && <>
    <div className="heading">
      <div><div className="eyebrow">YOUR PRODUCTS</div><h1>Catalog <em>library.</em></h1>
      <p>Import your products and choose a catalog for your next batch.</p></div>
    </div>
    <div className="import-grid">
      <div className="panel model-picker store-import">
        <div className="panel-icon"><Library /></div>
        <h2>Import from a store</h2>
        <form onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget;
          const fields = new FormData(form);
          const input = { platform: storePlatform, name: fields.get('name'), store: fields.get('store'),
            ...(storePlatform === 'shopify' ? { token: fields.get('token') } : {}) };
          void action(async () => {
            const imported = await post('/catalog/store', input);
            form.reset();
            setCatalog(imported.id);
          });
        }}>
          <label>Platform<select value={storePlatform} disabled={busy} onChange={event =>
            setStorePlatform(event.target.value === 'woocommerce' ? 'woocommerce' : 'shopify')}>
            <option value="shopify">Shopify</option>
            <option value="woocommerce">WooCommerce</option>
          </select></label>
          <label>Catalog name<input name="name" required maxLength={100} /></label>
          <label key={storePlatform}>{storePlatform === 'shopify' ? 'Shopify store hostname' : 'WooCommerce store URL'}
            <input name="store" required maxLength={200} placeholder={storePlatform === 'shopify' ? 'your-store.myshopify.com' : 'https://your-store.com'} />
          </label>
          {storePlatform === 'shopify' && <label>Admin API access token<input name="token" type="password" required maxLength={512} autoComplete="off" /></label>}
          <p>{storePlatform === 'shopify' ? 'Use a token with read_products access. The token is used for this import only.' : 'Ask your workspace operator to enable your store URL. This import uses your public product catalog.'}</p>
          <button className="primary" disabled={busy}><Plus size={17} /> Import store catalog</button>
        </form>
      </div>
      <div className="panel">
        <div className="panel-icon pale"><Upload /></div>
        <h2>Import your catalog</h2>
        <p id="csv-help">Use a CSV with title, price, and image_url columns. Images must use HTTPS.</p>
        <input type="file" accept=".csv,text/csv" aria-label="Choose product catalog CSV"
          aria-describedby="csv-help" disabled={busy} onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) importCsv(file);
          }} />
      </div>
    </div>
    <details className="panel model-picker">
      <summary>Sample catalog for testing</summary>
      <button className="outline" disabled={busy} onClick={() => void action(async () => {
        const imported = await post('/catalog/mock');
        setCatalog(imported.id);
      })}>Import mock.shop sample data</button>
    </details>
    <details className="panel model-picker">
      <summary>Add a product manually</summary>
      <form onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form);
        const useCurrent = fields.get('addToCatalog') === 'on' && selectedCatalog;
        const title = String(fields.get('productTitle') ?? '').trim();
        void action(async () => {
          const result = await post('/catalog/product', {
            catalogId: useCurrent ? catalog : undefined,
            name: (useCurrent ? `${selectedCatalog.name} · updated` : title).slice(0,100),
            title, image_url: String(fields.get('productImage') ?? '').trim(),
            price: Number(fields.get('productPrice')), currency: String(fields.get('productCurrency') ?? '').trim(),
          });
          setCatalog(result.id);
          setProductIds([]);
          setProductQuery('');
          form.reset();
        });
      }}>
        <div className="model-fields">
          <label>Product name<input name="productTitle" maxLength={200} required /></label>
          <label>Image URL<input name="productImage" type="url" placeholder="https://" required /></label>
          <label>Price<input name="productPrice" type="number" min="0" max="999999999" step="0.01" required /></label>
          <label>Currency<input name="productCurrency" defaultValue="INR" minLength={3} maxLength={3} required /></label>
        </div>
        {selectedCatalog && <label className="catalog-choice"><input name="addToCatalog" type="checkbox" /> Copy the current catalog and include this product</label>}
        <button className="primary" disabled={busy} type="submit">Save product</button>
      </form>
    </details>
    <section className="panel model-picker" aria-labelledby="model-picker-title">
      <h2 id="model-picker-title">Models</h2>
      <p>Choose the model each agent uses for this batch.</p>
      {(modelError || modelLibrary?.gatewayUnavailable) && <p role="status">
        {modelError || 'The OpenRouter catalog is temporarily unavailable.'}{' '}
        <button className="text-button" onClick={() => void loadModels()}>Reload models</button>
      </p>}
      {!modelLibrary && !modelError && <p role="status">Loading models…</p>}
      {modelLibrary && <>
        <label>Search models
          <input type="search" value={modelQuery} placeholder="Search by name or provider"
            onChange={event => setModelQuery(event.target.value)} />
        </label>
        <div className="model-fields">
          {modelRoles.map(({ id, label }) => {
            const chosen = selectedModels[id] ?? nativeModel?.id ?? '';
            const compatible = modelLibrary.models.filter(model => id !== 'critic' || model.vision);
            const query = modelQuery.trim().toLowerCase();
            const filtered = compatible.filter(model => model.id === chosen ||
              `${model.label} ${model.id}`.toLowerCase().includes(query));
            return <label key={id}>{label}
              <select value={chosen} disabled={busy || retryPending} onChange={event => {
                setSelectedModels(current => ({ ...current, [id]: event.target.value }));
              }}>
                <option value="" disabled>Choose a model</option>
                {chosen && !compatible.some(model => model.id === chosen) &&
                  <option value={chosen} disabled>{chosen} (unavailable)</option>}
                {filtered.map(model => <option key={model.id} value={model.id}>
                  {model.label}{model.id.startsWith('openrouter:') ? model.free ? ' · OpenRouter, free text tokens' : ' · OpenRouter, usage billed' : ''}
                </option>)}
              </select>
            </label>;
          })}
        </div>
        {retryPending && <p role="status">Retrying this submission keeps its original model choices.</p>}
        <label>Video engine
          <select value={videoModel} disabled={busy || retryPending} onChange={event => setVideoChoice(event.target.value)}>
            {modelLibrary.videoOptions.map(option => <option key={option.id} value={option.id}>
              {option.label}{option.paid ? ' · billed by fal' : ''}
            </option>)}
          </select>
        </label>
        <p>Narration: {modelLibrary.media.narration} · Captions: {modelLibrary.media.captions}</p>
      </>}
    </section>
    <div className="section-heading"><h2>Your catalogs</h2></div>
    {!data?.catalogs.length ? <div className="empty"><h3>No catalogs yet</h3><p>Import a catalog to start.</p></div>
      : <div className="catalog-list">
        {data.catalogs.map(item => <label className={`catalog-row ${catalog === item.id ? 'selected' : ''}`} key={item.id}>
          <div className="catalog-icon"><Library /></div>
          <div><strong>{item.name}</strong><p>{item.product_count} products</p></div>
          <input aria-label={`Select ${item.name}`} type="radio" name="catalog" checked={catalog === item.id}
            disabled={busy} onChange={() => { setCatalog(item.id); setProductIds([]); setProductQuery(''); }} />
        </label>)}
        <section className="panel model-picker" aria-label="Choose products">
          <h2>Choose products</h2>
          <p>Choose up to five items, or leave the selection empty to let the planner choose.</p>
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
                <input type="checkbox" checked={checked} disabled={busy || retryPending || (!checked && visibleProductIds.length >= 5)}
                  onChange={() => setProductIds(checked ? visibleProductIds.filter(id => id !== product.id) : [...visibleProductIds, product.id])} />
              </label>;
            })}
          </div>
          <p aria-live="polite">{visibleProductIds.length} of 5 selected</p>
        </section>
        <div className="catalog-actions">
          <p id="batch-help">{batchHelp}</p>
          <button className="primary" aria-describedby="batch-help"
            disabled={busy || !selectedCatalog || (!retryPending && !canSelectProducts) || !data?.readiness.canRender || (!retryPending && !hasModels)}
            onClick={generateBatch}><Sparkles size={16} /> {retryPending ? 'Retry submission' : visibleProductIds.length ? 'Generate selected reels' : previousBatch ? 'Generate another batch' : 'Generate five reels'}</button>
        </div>
      </div>}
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
  {tab==='reels'&&<><div className="heading"><div><div className="eyebrow">THE REVIEW ROOM</div><h1>Stories in <em>motion.</em></h1><p>See the plan, inspect each shot and review the final cut.</p></div></div><div className="summary-strip"><span><strong>{complete}</strong> finished reels</span><span><strong>{genuine}</strong> reels with generated video</span><span><strong>{reels.filter(r=>r.status==='needs_person').length}</strong> need attention</span></div>{reels.length?<ReelList reels={reels} shots={shots} expanded={expanded} setExpanded={setExpanded} comments={comments} setComments={setComments} action={action} busy={busy}/>:<div className="empty"><div className="empty-icon"><Clapperboard/></div><h3>Nothing on the timeline yet</h3><p>Start a batch from your catalog to see your reels here.</p><button className="outline" onClick={()=>setTab('catalog')}>Go to catalog</button></div>}<div className="section-heading"><div><h2>Activity &amp; provider calls</h2><p>Persisted calls include trace, job, shot version, graph stage, and prompt hash.</p></div></div><div className="activity">{data?.jobs.map(j=>{const issue=j.status==='needs_person'?reelFailure(j,data.logs):null;return <div key={j.id}><span className={`status ${j.status}`}>{j.status.replace('_',' ')}</span><strong>{j.kind}</strong><span>{issue?issue.title+' · '+issue.description:j.error||`${j.attempts} attempt(s)`}</span>{issue?.canRetry&&<button className="text-button" onClick={()=>void action(()=>post(`/jobs/${j.id}/retry`))}>Retry</button>}</div>})}{data?.logs.map((l,i)=><div key={i}><span className={`status ${l.status}`}>{l.status}</span><strong>{l.agent_name||l.operation}</strong><span>{l.provider} · {l.model} · {l.duration_ms} ms · {l.cost_usd===null?'cost unavailable':`$${l.cost_usd} (${l.cost_source})`} {l.error&&`· ${l.error}`}</span><small>stage {l.graph_node||'—'} · job {l.job_id||'—'} · reel {l.reel_id||'—'} · shot {l.shot_id?`${l.shot_id} v${l.shot_version||1}`:'—'} · prompt {l.prompt_version||'—'} · trace {l.trace_id||'—'}</small></div>)}</div></>}
  </div></main></div>;
}
// Presentational metric tile used by the overview dashboard.
function Stat({label,value,hint,icon}:{label:string,value:any,hint:string,icon:React.ReactNode}){return <div className="stat"><div className="stat-top"><span>{label}</span><div>{icon}</div></div><strong>{value}</strong><p>{hint}</p></div>}
// Reusable reel accordion; finished items expose video playback, download, approval, and shot-level details.
function ReelList({reels,expanded,setExpanded,comments,setComments,action,busy}:any){return <div className="reels">{reels.map((r:any)=><article className="reel" key={r.id}><button type="button" className="reel-head reel-toggle" aria-expanded={expanded===r.id} onClick={()=>setExpanded(expanded===r.id?'':r.id)}><img src={r.image_url} alt=""/><div className="reel-title"><span className="eyebrow">PRODUCT {String(r.rank).padStart(2,'0')}</span><h3>{r.title}</h3><p>{r.selection?.reason}</p></div><span className={`status ${r.status}`}>{r.status.replaceAll('_',' ')}</span><ChevronDown className={expanded===r.id?'turned':''} size={19}/></button>{expanded===r.id&&<div className="reel-details"><div className="detail-layout"><div>{r.asset_id?<><video controls preload="metadata" src={`/api/assets/${r.asset_id}`}/><a className="outline download" href={`/api/assets/${r.asset_id}`} download><Download size={15}/> Download reel</a><div className="review-buttons"><button onClick={()=>void action(()=>post(`/reels/${r.id}/review`,{action:'approved'}))}><Check size={15}/> Approve</button><button onClick={()=>{const comment=window.prompt('Reason for rejection');if(comment)void action(()=>post(`/reels/${r.id}/review`,{action:'rejected',comment}));}}><X size={15}/> Reject</button></div><p className="subtle">Review status: {r.review_status}</p></>:<div className="preview-empty"><Clapperboard/><p>Preview appears when the reel is ready.</p></div>}</div><DecisionDetails reelId={r.id} reelStatus={r.status} comments={comments} setComments={setComments} action={action} busy={busy} refreshToken={r.refreshToken}/></div></div>}</article>)}</div>}

createRoot(document.getElementById('root')!).render(<App/>);
