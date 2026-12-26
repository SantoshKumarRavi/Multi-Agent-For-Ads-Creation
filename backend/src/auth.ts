import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import type { Database } from './database.js';
import type { Config } from './config.js';

export type Identity = { id: string; tenant_id: string; username: string; brand: string };
// Session storage uses token digests so a database read cannot directly expose valid browser cookies.
export const digest = (text: string) => createHash('sha256').update(text).digest('hex');
// Salted, deliberately expensive password hash used by registration and login.
export function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
// Constant-time comparison avoids leaking hash-match timing information.
export function verifyPassword(password: string, hash: string) {
  const [salt, expected] = hash.split(':');
  return timingSafeEqual(Buffer.from(expected, 'hex'), scryptSync(password, salt, 64));
}
// Session/auth service instantiated in main.ts and used by registration, login, logout, and protected API requests.
export class Auth {
  private attempts = new Map<string, { count: number; until: number }>();
  private registrationAttempts = new Map<string, { count: number; until: number }>();
  constructor(private db: Database, private config: Config) {}
  // Apply a small per-IP window before creating workspaces so public sign-up cannot be used to exhaust free-tier storage.
  private allowRegistration(ip: string) {
    const now = Date.now();
    if (this.registrationAttempts.size > 10000) for (const [key, value] of this.registrationAttempts) if (value.until < now) this.registrationAttempts.delete(key);
    const limit = this.registrationAttempts.get(ip) ?? { count: 0, until: now + 3600000 };
    if (limit.until < now) { limit.count = 0; limit.until = now + 3600000; }
    limit.count++;
    this.registrationAttempts.set(ip, limit);
    if (limit.count > 5) throw new HttpException('Too many workspace sign-up attempts. Try again in one hour.', 429);
  }
  // Create tenant, user, and initial tenant budget in one transaction, then issue a session.
  async register(username: string, password: string, brand: string, ip?: string) {
    if (ip) this.allowRegistration(ip);
    const userId = randomUUID(), tenantId = randomUUID();
    const hash = passwordHash(password);
    try {
      await this.db.transaction(async tx => {
        await tx.query('INSERT INTO tenants(id,name) VALUES($1,$2)', [tenantId, brand]);
        await tx.query('INSERT INTO users(id,tenant_id,username,password_hash) VALUES($1,$2,$3,$4)', [userId, tenantId, username.toLowerCase(), hash]);
        await tx.query('INSERT INTO budgets(id,seconds_limit,credits_limit) VALUES($1,$2,$3)',
          ['tenant:' + tenantId, this.config.TENANT_VIDEO_SECONDS, this.config.TENANT_VIDEO_CREDITS]);
      });
    } catch (e: any) {
      if (e.code === '23505') throw new HttpException('Username already exists', 409);
      throw e;
    }
    return this.login(username, password, 'registration:' + userId);
  }
  // Login endpoint uses per-IP throttling and the same failure response for unknown users and bad passwords.
  async login(username: string, password: string, ip: string) {
    const now = Date.now();
    if (this.attempts.size > 10000) for (const [key, value] of this.attempts) if (value.until < now) this.attempts.delete(key);
    const key = ip;
    const limit = this.attempts.get(key) ?? { count: 0, until: now + 60000 };
    if (limit.until < now) { limit.count = 0; limit.until = now + 60000; }
    limit.count++; this.attempts.set(key, limit);
    if (limit.count > 10) throw new HttpException('Too many login attempts. Try again in one minute.', 429);
    const [user] = await this.db.query('SELECT * FROM users WHERE username=$1', [username.toLowerCase()]);
    const hash = user?.password_hash ?? passwordHash('dummy-password');
    if (!verifyPassword(password, hash) || !user) throw new HttpException('Invalid username or password', 401);
    const token = randomBytes(32).toString('hex');
    await this.db.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)', [digest(token), user.id, new Date(now + 86400000)]);
    return { token };
  }
  // Protected API routes resolve the cookie to a user and tenant; callers never supply tenant identity themselves.
  async resolve(token?: string): Promise<Identity> {
    if (!token) throw new HttpException('Sign in to continue', 401);
    const [user] = await this.db.query<Identity>(`SELECT u.id,u.tenant_id,u.username,t.name AS brand FROM sessions s
      JOIN users u ON u.id=s.user_id JOIN tenants t ON t.id=u.tenant_id WHERE s.token_hash=$1 AND s.expires_at>now()`, [digest(token)]);
    if (!user) throw new HttpException('Session expired. Sign in again.', 401);
    return user;
  }
  // Invalidate the saved session; the HTTP handler also clears the client cookie.
  async logout(token: string) { await this.db.query('DELETE FROM sessions WHERE token_hash=$1', [digest(token)]); }
}
