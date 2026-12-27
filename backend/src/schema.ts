// Idempotent DDL run by Database.open; defines tenant-owned workflow, audit, budget, and asset records.
export const schema = `
CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY);
CREATE TABLE IF NOT EXISTS tenants (id text PRIMARY KEY, name text NOT NULL);
CREATE TABLE IF NOT EXISTS users (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id), username text UNIQUE NOT NULL,
 password_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS catalogs (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id), name text NOT NULL,
 source text NOT NULL, fingerprint text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id, fingerprint)
);
CREATE TABLE IF NOT EXISTS template_settings (
 tenant_id text PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 template jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS products (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id), catalog_id text NOT NULL REFERENCES catalogs(id),
 source_id text NOT NULL, title text NOT NULL, price numeric(12,2) NOT NULL CHECK(price >= 0),
 currency text NOT NULL, image_url text NOT NULL, facts jsonb NOT NULL,
 UNIQUE(catalog_id, source_id)
);
ALTER TABLE products ADD COLUMN IF NOT EXISTS available boolean NOT NULL DEFAULT true;
CREATE TABLE IF NOT EXISTS batches (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id), catalog_id text NOT NULL REFERENCES catalogs(id),
 idempotency_key text NOT NULL, status text NOT NULL DEFAULT 'queued', error text,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id, idempotency_key)
);
ALTER TABLE batches DROP CONSTRAINT IF EXISTS batches_tenant_id_catalog_id_key;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS model_selections jsonb NOT NULL DEFAULT '{}';
ALTER TABLE batches ADD COLUMN IF NOT EXISTS product_ids jsonb;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS video_model text;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS template jsonb NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS reels (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id), batch_id text NOT NULL REFERENCES batches(id),
 product_id text NOT NULL REFERENCES products(id), rank integer NOT NULL, selection jsonb NOT NULL,
 status text NOT NULL DEFAULT 'queued', review_status text NOT NULL DEFAULT 'pending',
 asset_id text, error text, UNIQUE(batch_id, product_id)
);
CREATE TABLE IF NOT EXISTS shots (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id), reel_id text NOT NULL REFERENCES reels(id),
 ordinal integer NOT NULL CHECK(ordinal BETWEEN 1 AND 3), version integer NOT NULL DEFAULT 1,
 plan jsonb NOT NULL, decision jsonb NOT NULL, status text NOT NULL DEFAULT 'queued',
 asset_id text, actual_mode text, critic jsonb, comment text, UNIQUE(reel_id,ordinal,version)
);
CREATE TABLE IF NOT EXISTS jobs (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id), batch_id text NOT NULL REFERENCES batches(id),
 reel_id text REFERENCES reels(id), shot_id text REFERENCES shots(id), kind text NOT NULL,
 status text NOT NULL DEFAULT 'queued', locked_by text, locked_until timestamptz,
 attempts integer NOT NULL DEFAULT 0, error text, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(batch_id,kind,reel_id,shot_id)
);
  ALTER TABLE shots ADD COLUMN IF NOT EXISTS progress jsonb;
  CREATE TABLE IF NOT EXISTS shot_events (
    id bigserial PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id), shot_id text NOT NULL REFERENCES shots(id),
    stage text NOT NULL, state text NOT NULL, message text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS shot_events_shot ON shot_events(tenant_id,shot_id,id);
CREATE TABLE IF NOT EXISTS budgets (
 id text PRIMARY KEY, seconds_limit numeric NOT NULL CHECK(seconds_limit >= 0),
 credits_limit numeric NOT NULL CHECK(credits_limit >= 0), seconds_used numeric NOT NULL DEFAULT 0,
 credits_used numeric NOT NULL DEFAULT 0, seconds_reserved numeric NOT NULL DEFAULT 0,
 credits_reserved numeric NOT NULL DEFAULT 0,
 CHECK(seconds_used + seconds_reserved <= seconds_limit),
 CHECK(credits_used + credits_reserved <= credits_limit),
 CHECK(seconds_used >= 0 AND credits_used >= 0 AND seconds_reserved >= 0 AND credits_reserved >= 0)
);
CREATE TABLE IF NOT EXISTS reservations (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id),
 seconds numeric NOT NULL, credits numeric NOT NULL, status text NOT NULL DEFAULT 'reserved'
);
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS provider_slot_until timestamptz;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS available_at timestamptz NOT NULL DEFAULT now();
CREATE TABLE IF NOT EXISTS budget_events (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id), reservation_id text NOT NULL,
 outcome text NOT NULL, reason text NOT NULL, details jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,reservation_id,outcome,reason)
);
CREATE TABLE IF NOT EXISTS provider_snapshots (
 provider text PRIMARY KEY, snapshot jsonb NOT NULL, synced_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_calls (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id), call_key text NOT NULL UNIQUE,
 provider text NOT NULL, model text NOT NULL, operation text NOT NULL, prompt_version text NOT NULL,
 status text NOT NULL, attempt integer NOT NULL, input_units jsonb NOT NULL DEFAULT '{}',
 output_units jsonb NOT NULL DEFAULT '{}', duration_ms integer NOT NULL DEFAULT 0,
 cost_usd numeric, cost_source text NOT NULL DEFAULT 'unavailable', request_id text,
 response jsonb, error text, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS trace_id text;
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS run_id text;
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS job_id text;
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS batch_id text;
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS reel_id text;
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS shot_id text;
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS shot_version integer;
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS graph_node text;
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS agent_name text;
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS prompt_hash text;
CREATE INDEX IF NOT EXISTS calls_run ON ai_calls(tenant_id,run_id,created_at);
CREATE TABLE IF NOT EXISTS agent_events (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id), trace_id text,
 run_id text, job_id text, batch_id text, reel_id text, shot_id text, shot_version integer,
 review_round integer NOT NULL DEFAULT 0, delegator text NOT NULL, delegate text NOT NULL, task text NOT NULL,
 status text NOT NULL, findings jsonb NOT NULL DEFAULT '{}', tool_calls jsonb NOT NULL DEFAULT '[]', duration_ms integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,job_id,review_round,delegator,delegate,task)
);
ALTER TABLE agent_events ADD COLUMN IF NOT EXISTS tool_calls jsonb NOT NULL DEFAULT '[]';
CREATE TABLE IF NOT EXISTS assets (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id), reel_id text REFERENCES reels(id),
 shot_id text REFERENCES shots(id), kind text NOT NULL, path text NOT NULL, checksum text NOT NULL,
 metadata jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public_media_tokens (
 asset_id text PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
 token_hash text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS review_events (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id), reel_id text NOT NULL REFERENCES reels(id),
 shot_id text REFERENCES shots(id), user_id text NOT NULL REFERENCES users(id), action text NOT NULL,
 comment text, idempotency_key text, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS jobs_claim ON jobs(status,locked_until);
CREATE INDEX IF NOT EXISTS products_tenant ON products(tenant_id,catalog_id);
CREATE INDEX IF NOT EXISTS calls_tenant ON ai_calls(tenant_id,created_at);
CREATE TABLE IF NOT EXISTS leads (
 id text PRIMARY KEY, reference text UNIQUE NOT NULL, name text NOT NULL, email text NOT NULL,
 store_url text, goal text, message text, source text, sku_count integer NOT NULL DEFAULT 0,
 catalog_csv text, audit jsonb NOT NULL DEFAULT '{}', studio jsonb NOT NULL DEFAULT '{}',
 ip_hash text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS leads_created ON leads(created_at DESC);
CREATE TABLE IF NOT EXISTS public_renders (
 id text PRIMARY KEY, token_hash text UNIQUE NOT NULL, storage_path text NOT NULL,
 filename text NOT NULL, mime text NOT NULL, bytes integer NOT NULL,
 meta jsonb NOT NULL DEFAULT '{}', ip_hash text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS public_renders_created ON public_renders(created_at DESC);
INSERT INTO schema_migrations(version) VALUES(1) ON CONFLICT DO NOTHING;
`;
