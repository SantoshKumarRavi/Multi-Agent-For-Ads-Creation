import type { Database } from './database.js';
import type { Config } from './config.js';
import { randomUUID } from 'node:crypto';

// Budget service instantiated in main.ts; coordinates per-brand and shared-provider caps in PostgreSQL.
export class Budget {
  constructor(private db: Database, private config: Config) {}
  // Heartbeat used during a long provider request so another worker will not claim the same concurrency slot.
  async keepProviderSlot(id:string) {
    await this.db.query("UPDATE reservations SET provider_slot_until=$1 WHERE id=$2 AND status='reserved' AND provider_slot_until>now()",[new Date(Date.now()+this.config.PROVIDER_TIMEOUT_MS+60000),id]);
  }
  // Startup repair: release only confirmed quota rejections with no successful or in-flight matching call.
  async reconcileRejectedReservations() {
    const rows=await this.db.query(`SELECT DISTINCT r.id FROM reservations r JOIN ai_calls c
      ON c.tenant_id=r.tenant_id AND c.call_key LIKE r.tenant_id || ':' || r.id || ':%'
      WHERE r.status='reserved' AND c.operation='image_to_video' AND c.status IN ('uncertain','failed')
      AND c.error ILIKE '%exceeded your free ZeroGPU quota%'
      AND NOT EXISTS(SELECT 1 FROM ai_calls active WHERE active.tenant_id=r.tenant_id
        AND active.call_key LIKE r.tenant_id || ':' || r.id || ':%' AND active.status IN ('started','succeeded'))`);
    for(const row of rows) await this.settle(row.id,true);
    return rows.length;
  }
  // Dashboard limit edit; existing usage/reservations cannot be made invalid by lowering a cap.
  async updateLimits(tenant: string, scope: 'shared' | 'brand', seconds: number, credits: number) {
    const id = scope === 'shared' ? 'provider:huggingface' : 'tenant:' + tenant;
    return this.db.transaction(async tx => {
      const [row] = await tx.query('SELECT * FROM budgets WHERE id=$1 FOR UPDATE', [id]);
      if (!row) throw new Error('Budget not found');
      if (seconds < +row.seconds_used + +row.seconds_reserved || credits < +row.credits_used + +row.credits_reserved) {
        throw new Error('Limits cannot be lower than usage plus reservations');
      }
      await tx.query('UPDATE budgets SET seconds_limit=$1, credits_limit=$2 WHERE id=$3', [seconds, credits, id]);
    });
  }
  // Called before Hugging Face submission. Ordered row locks make shared + tenant checks atomic across parallel jobs.
  async reserve(tenant: string, id: string, seconds = this.config.I2V_MAX_SECONDS, credits = this.config.I2V_CREDITS_PER_CALL) {
    if (seconds <= 0 || credits <= 0) throw new Error('Reservation units must be positive');
    return this.db.transaction(async tx => {
      // Lock the shared provider first for consistent ordering across all tenants.
      const rows = await tx.query('SELECT * FROM budgets WHERE id IN ($1,$2) ORDER BY id FOR UPDATE', ['provider:huggingface', 'tenant:' + tenant]);
      const [existing] = await tx.query('SELECT * FROM reservations WHERE id=$1', [id]);
      const [inFlight] = await tx.query("SELECT count(*)::int AS count FROM reservations WHERE status='reserved' AND provider_slot_until>now()");
      if (existing) {
        if (existing.tenant_id !== tenant || +existing.seconds !== seconds || +existing.credits !== credits) throw new Error('Reservation key conflict');
        if(existing.status==='released') return false;
        if(existing.status==='consumed') return true;
        const [call]=await tx.query("SELECT status FROM ai_calls WHERE tenant_id=$1 AND call_key LIKE $1 || ':' || $2 || ':%' ORDER BY attempt DESC LIMIT 1",[tenant,id]);
        if(call && call.status!=='retryable') return true;
        if(existing.provider_slot_until && new Date(existing.provider_slot_until).getTime()>Date.now()) return true;
        if(inFlight.count>=this.config.VIDEO_PROVIDER_CONCURRENCY) return false;
        await tx.query('UPDATE reservations SET provider_slot_until=$1 WHERE id=$2',[new Date(Date.now()+this.config.PROVIDER_TIMEOUT_MS+60000),id]);
        return true;
      }
      const insufficient = rows.length !== 2 || rows.some(r => +r.seconds_limit - +r.seconds_used - +r.seconds_reserved < seconds || +r.credits_limit - +r.credits_used - +r.credits_reserved < credits);
      if (insufficient || inFlight.count >= this.config.VIDEO_PROVIDER_CONCURRENCY) {
        const reason = insufficient ? 'Insufficient available application budget' : 'Provider concurrency limit reached';
        await tx.query(`INSERT INTO budget_events(id,tenant_id,reservation_id,outcome,reason,details)
          VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,reservation_id,outcome,reason) DO NOTHING`,
          [randomUUID(),tenant,id,insufficient?'denied':'waiting',reason,JSON.stringify({requested_seconds:seconds,requested_credits:credits,accounts:rows.map(r=>({scope:r.id.startsWith('tenant:')?'brand':'shared',remaining_seconds:+r.seconds_limit-+r.seconds_used-+r.seconds_reserved,remaining_credits:+r.credits_limit-+r.credits_used-+r.credits_reserved})),in_flight:inFlight.count,concurrency_limit:this.config.VIDEO_PROVIDER_CONCURRENCY})]);
        return false;
      }
      await tx.query(`UPDATE budgets SET seconds_reserved=seconds_reserved+$1, credits_reserved=credits_reserved+$2 WHERE id IN ($3,$4)`, [seconds, credits, 'provider:huggingface', 'tenant:' + tenant]);
      await tx.query('INSERT INTO reservations(id,tenant_id,seconds,credits,provider_slot_until) VALUES($1,$2,$3,$4,$5)', [id, tenant, seconds, credits,new Date(Date.now()+this.config.PROVIDER_TIMEOUT_MS+60000)]);
      await tx.query(`INSERT INTO budget_events(id,tenant_id,reservation_id,outcome,reason,details) VALUES($1,$2,$3,'approved',$4,$5) ON CONFLICT(tenant_id,reservation_id,outcome,reason) DO NOTHING`,
        [randomUUID(),tenant,id,'Application budget reserved',JSON.stringify({requested_seconds:seconds,requested_credits:credits})]);
      return true;
    });
  }
  // Release confirmed unused capacity, or conservatively move the upper-bound reservation into used totals.
  async settle(id: string, release = false) {
    await this.db.transaction(async tx => {
      // Same lock order as reserve avoids deadlocks under external PostgreSQL.
      const [hint] = await tx.query('SELECT * FROM reservations WHERE id=$1', [id]);
      if (!hint) throw new Error('Missing reservation');
      await tx.query('SELECT id FROM budgets WHERE id IN ($1,$2) ORDER BY id FOR UPDATE', ['provider:huggingface', 'tenant:' + hint.tenant_id]);
      const [r] = await tx.query('SELECT * FROM reservations WHERE id=$1 FOR UPDATE', [id]);
      if (r.status !== 'reserved') return;
      await tx.query(`UPDATE budgets SET seconds_reserved=seconds_reserved-$1, credits_reserved=credits_reserved-$2,
        seconds_used=seconds_used+$3,credits_used=credits_used+$4 WHERE id IN ($5,$6)`,
        [r.seconds, r.credits, release ? 0 : r.seconds, release ? 0 : r.credits, 'provider:huggingface', 'tenant:' + r.tenant_id]);
      await tx.query('UPDATE reservations SET status=$1,provider_slot_until=NULL WHERE id=$2', [release ? 'released' : 'consumed', id]);
      await tx.query(`INSERT INTO budget_events(id,tenant_id,reservation_id,outcome,reason,details) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,reservation_id,outcome,reason) DO NOTHING`,
        [randomUUID(),r.tenant_id,id,release?'released':'consumed',release?'Reservation released after confirmed no usage':'Reservation charged to internal cap',JSON.stringify({seconds:Number(r.seconds),credits:Number(r.credits)})]);
    });
  }
  // Dashboard and Budget-agent input; labels these as application caps, not provider account balances.
  async snapshot(tenant: string) {
    const rows = await this.db.query('SELECT * FROM budgets WHERE id IN ($1,$2) ORDER BY id', ['provider:huggingface', 'tenant:' + tenant]);
    return rows.map(r => ({ ...r, scope: r.id.startsWith('provider:') ? 'shared provider account' : 'brand',
      remaining_seconds: +r.seconds_limit - +r.seconds_used - +r.seconds_reserved,
      remaining_credits: +r.credits_limit - +r.credits_used - +r.credits_reserved,
      source: 'configured_internal_cap', provider_remaining: null, provider_gpu_seconds: null,
      note: 'Configured application cap. Provider account balance is unavailable. Credits use the configured per-call upper bound.' }));
  }
}
