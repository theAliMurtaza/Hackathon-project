import { Pool } from 'pg';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Scan, Settings } from '../shared/types.ts';
import { defaultSettings } from '../shared/types.ts';

export interface Store {
  saveScan(scan: Scan): Promise<void>;
  getScan(id: string, userId: string): Promise<Scan | undefined>;
  history(userId: string): Promise<Scan[]>;
  settings(userId: string): Promise<Settings>;
  saveSettings(userId: string, value: Settings): Promise<void>;
  deleteData(userId: string): Promise<void>;
  recoverInterrupted(): Promise<void>;
  close(): Promise<void>;
}

export async function createStore(options: { databaseUrl?: string; path?: string; production?: boolean } = {}): Promise<Store> {
  if (options.databaseUrl) {
    const url = new URL(options.databaseUrl);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('DATABASE_URL must be a PostgreSQL connection string.');
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    // URL SSL options override Pool.ssl. Remote databases always use verified TLS.
    for (const name of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'uselibpqcompat']) url.searchParams.delete(name);
    const pool = new Pool({ connectionString: url.toString(), ssl: local && !options.production ? false : { rejectUnauthorized: true }, enableChannelBinding: true, max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 15000, statement_timeout: 15000, query_timeout: 20000 });
    pool.on('error', () => console.error('Database connection interrupted; the next request will reconnect.'));
    try {
      await pool.query('CREATE TABLE IF NOT EXISTS scans (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, data JSONB NOT NULL)');
      await pool.query('CREATE INDEX IF NOT EXISTS scan_owner ON scans(user_id, created_at)');
      await pool.query('CREATE TABLE IF NOT EXISTS settings (user_id TEXT PRIMARY KEY, data JSONB NOT NULL)');
    } catch (error) { await pool.end(); throw error; }
    return {
      async saveScan(scan) { await pool.query('INSERT INTO scans (id,user_id,created_at,data) VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT (id) DO UPDATE SET data=EXCLUDED.data WHERE scans.user_id=EXCLUDED.user_id', [scan.id, scan.userId, scan.createdAt, JSON.stringify(scan)]); },
      async getScan(id, userId) { return (await pool.query('SELECT data FROM scans WHERE id=$1 AND user_id=$2', [id, userId])).rows[0]?.data; },
      async history(userId) { return (await pool.query('SELECT data FROM scans WHERE user_id=$1 ORDER BY created_at DESC LIMIT 200', [userId])).rows.map(row => row.data); },
      async settings(userId) { const row = (await pool.query('SELECT data FROM settings WHERE user_id=$1', [userId])).rows[0]; return { ...defaultSettings, ...row?.data }; },
      async saveSettings(userId, value) { await pool.query('INSERT INTO settings (user_id,data) VALUES ($1,$2::jsonb) ON CONFLICT (user_id) DO UPDATE SET data=EXCLUDED.data', [userId, JSON.stringify(value)]); },
      async deleteData(userId) {
        const client = await pool.connect();
        try { await client.query('BEGIN'); await client.query('DELETE FROM scans WHERE user_id=$1', [userId]); await client.query('DELETE FROM settings WHERE user_id=$1', [userId]); await client.query('COMMIT'); }
        catch (error) { await client.query('ROLLBACK'); throw error; }
        finally { client.release(); }
      },
      async recoverInterrupted() {
        // Run once on boot: this application deliberately uses a single worker process.
        await pool.query(`UPDATE scans SET data = data || $1::jsonb WHERE data->>'status' IN ('queued','running')`, [JSON.stringify({ status: 'failed', stage: 'Interrupted', error: 'Server restarted during the scan. Please run it again.' })]);
        await pool.query("DELETE FROM scans WHERE user_id LIKE 'demo-%' AND created_at < $1", [new Date(Date.now() - 86400000).toISOString()]);
        await pool.query("DELETE FROM settings WHERE user_id LIKE 'demo-%' AND user_id NOT IN (SELECT user_id FROM scans)");
      },
      async close() { await pool.end(); }
    };
  }
  if (options.production) throw new Error('DATABASE_URL is required in production. Configure the Neon PostgreSQL connection string.');
  // Retain SQLite for offline development and existing local reports.
  const { DatabaseSync } = await import('node:sqlite');
  const path = options.path || './data/deploydock.sqlite';
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS scans (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, data TEXT NOT NULL); CREATE INDEX IF NOT EXISTS scan_owner ON scans(user_id, created_at); CREATE TABLE IF NOT EXISTS settings (user_id TEXT PRIMARY KEY, data TEXT NOT NULL)');
  const store: Store = {
    async saveScan(scan) { db.prepare('INSERT INTO scans VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE scans.user_id=excluded.user_id').run(scan.id, scan.userId, scan.createdAt, JSON.stringify(scan)); },
    async getScan(id, userId) { const row = db.prepare('SELECT data FROM scans WHERE id=? AND user_id=?').get(id, userId); return row ? JSON.parse(String(row.data)) : undefined; },
    async history(userId) { return db.prepare('SELECT data FROM scans WHERE user_id=? ORDER BY created_at DESC LIMIT 200').all(userId).map(row => JSON.parse(String(row.data))); },
    async settings(userId) { const row = db.prepare('SELECT data FROM settings WHERE user_id=?').get(userId); return { ...defaultSettings, ...(row ? JSON.parse(String(row.data)) : {}) }; },
    async saveSettings(userId, value) { db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(userId, JSON.stringify(value)); },
    async deleteData(userId) { db.exec('BEGIN'); try { db.prepare('DELETE FROM scans WHERE user_id=?').run(userId); db.prepare('DELETE FROM settings WHERE user_id=?').run(userId); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; } },
    async recoverInterrupted() { for (const row of db.prepare('SELECT data FROM scans').all()) { const scan: Scan = JSON.parse(String(row.data)); if (['running', 'queued'].includes(scan.status)) { scan.status = 'failed'; scan.stage = 'Interrupted'; scan.error = 'Server restarted during the scan. Please run it again.'; await store.saveScan(scan); } } },
    async close() { db.close(); }
  };
  return store;
}

let instance: Promise<Store> | undefined;
export function initialize() {
  return instance ??= createStore({ databaseUrl: process.env.DATABASE_URL, path: process.env.DATABASE_PATH, production: process.env.NODE_ENV === 'production' }).then(async store => { try { await store.recoverInterrupted(); return store; } catch (error) { await store.close(); throw error; } });
}
export async function saveScan(scan: Scan) { return (await initialize()).saveScan(scan); }
export async function getScan(id: string, userId: string) { return (await initialize()).getScan(id, userId); }
export async function history(userId: string) { return (await initialize()).history(userId); }
export async function settings(userId: string) { return (await initialize()).settings(userId); }
export async function saveSettings(userId: string, value: Settings) { return (await initialize()).saveSettings(userId, value); }
export async function deleteData(userId: string) { return (await initialize()).deleteData(userId); }
export async function close() { if (instance) { await (await instance).close(); instance = undefined; } }
