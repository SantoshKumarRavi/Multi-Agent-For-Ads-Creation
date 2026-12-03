import type { Database } from './database.js';

export async function reportProgress(db: Database, tenant: string, shot: string, stage: string, message: string, state = 'running') {
  // Workflow/worker stages call this to persist both the current display state and an append-only event for history.
  const progress = {stage, message, state, updated_at:new Date().toISOString()};
  await db.transaction(async tx => {
    const updated=await tx.query('UPDATE shots SET progress=$1 WHERE id=$2 AND tenant_id=$3 RETURNING id', [JSON.stringify(progress),shot,tenant]);
    if(!updated.length) return;
    await tx.query('INSERT INTO shot_events(tenant_id,shot_id,stage,state,message) VALUES($1,$2,$3,$4,$5)', [tenant,shot,stage,state,message]);
  });
}
