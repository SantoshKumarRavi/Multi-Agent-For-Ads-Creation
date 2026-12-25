import type { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { schema } from './schema.js';
import type { Config } from './config.js';

export interface Sql {
  query<T = any>(sql: string, params?: any[]): Promise<T[]>;
}
// Database adapter instantiated during server startup; exposes one parameterized SQL/transaction API to services.
export class Database implements Sql {
  private embedded?: PGlite;
  private pool?: pg.Pool;
  private tail: Promise<unknown> = Promise.resolve();
  getNativePool() { return this.pool; }
  // Hosted mode connects to PostgreSQL; local mode uses persistent PGlite and tests use in-memory PGlite.
  async open(config: Config) {
    if (config.DATABASE_URL && config.LOCAL_DEMO_MODE !== 'true') {
      // Strip URI SSL overrides so TLS certificate verification stays enabled.
      const url = new URL(config.DATABASE_URL);
      for (const key of ['sslmode','sslcert','sslkey','sslrootcert','uselibpqcompat']) url.searchParams.delete(key);
      if (config.DATABASE_SSL_CA_FILE) await readFile(config.DATABASE_SSL_CA_FILE, 'utf8').catch(() => {
        throw new Error('Supabase CA certificate not found. Set DATABASE_SSL_CA_FILE to the certificate downloaded from Database Settings → SSL Configuration.');
      });
      this.pool = new pg.Pool({ connectionString: url.href, max: 5,
        connectionTimeoutMillis: 12000, idleTimeoutMillis: 30000,
        application_name: 'catalog-to-reels', options: '-c search_path=grapes,pg_catalog',
        ssl: { rejectUnauthorized: true, ...(config.DATABASE_SSL_CA_FILE ? {ca: await readFile(config.DATABASE_SSL_CA_FILE, 'utf8')} : {}) },
      });
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT pg_advisory_xact_lock(hashtext('grapes.schema'))");
        await client.query('CREATE SCHEMA IF NOT EXISTS grapes');
        await client.query('REVOKE ALL ON SCHEMA grapes FROM PUBLIC');
        await client.query(schema);
        await client.query(`DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
            REVOKE ALL ON SCHEMA grapes FROM anon;
            REVOKE ALL ON ALL TABLES IN SCHEMA grapes FROM anon;
          END IF;
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
            REVOKE ALL ON SCHEMA grapes FROM authenticated;
            REVOKE ALL ON ALL TABLES IN SCHEMA grapes FROM authenticated;
          END IF;
        END $$`);
        await client.query('COMMIT');
      } catch (error) { await client.query('ROLLBACK'); throw error; }
      finally { client.release(); }
    } else {
      if (config.NODE_ENV !== 'test' && config.LOCAL_DEMO_MODE !== 'true') throw new Error('DATABASE_URL is required unless LOCAL_DEMO_MODE=true.');
      const { PGlite } = await import('@electric-sql/pglite');
      this.embedded = new PGlite(config.LOCAL_DEMO_MODE === 'true' ? config.LOCAL_DB_DIR : undefined);
      await this.embedded.exec(schema);
    }
    await this.query('INSERT INTO budgets(id,seconds_limit,credits_limit) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      ['provider:huggingface', config.PROVIDER_VIDEO_SECONDS, config.PROVIDER_VIDEO_CREDITS]);
    return this;
  }
  // Serialize embedded operations because the local test database has one in-process engine.
  private serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.tail.then(run, run);
    this.tail = next.catch(() => {});
    return next;
  }
  // Shared parameterized-query interface used by all backend services.
  async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    if (this.pool) return (await this.pool.query(sql, params)).rows;
    return this.serial(async () => (await this.embedded!.query<T>(sql, params)).rows);
  }
  // Run multi-step updates atomically (especially job claims and budget reservations).
  async transaction<T>(run: (tx: Sql) => Promise<T>): Promise<T> {
    if (this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const result = await run({ query: async (s, p) => (await client.query(s, p)).rows });
        await client.query('COMMIT');
        return result;
      } catch (error) { await client.query('ROLLBACK'); throw error; }
      finally { client.release(); }
    }
    return this.serial(() => this.embedded!.transaction(async tx => run({
      query: async <R>(s: string, p: any[] = []) => (await tx.query<R>(s, p)).rows,
    })));
  }
  // Graceful server/test shutdown closes whichever database connection was opened.
  async close() { await this.tail; await this.pool?.end(); await this.embedded?.close(); }
}
