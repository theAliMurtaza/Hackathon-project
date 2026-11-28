import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Scan, Settings } from '../shared/types.ts';
import { defaultSettings } from '../shared/types.ts';
const path = process.env.DATABASE_PATH || './data/deploydock.sqlite';
if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
const db = new DatabaseSync(path);
db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS scans (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, data TEXT NOT NULL); CREATE INDEX IF NOT EXISTS scan_owner ON scans(user_id, created_at); CREATE TABLE IF NOT EXISTS settings (user_id TEXT PRIMARY KEY, data TEXT NOT NULL)');
export const saveScan = (scan: Scan) => db.prepare('INSERT OR REPLACE INTO scans VALUES (?,?,?,?)').run(scan.id, scan.userId, scan.createdAt, JSON.stringify(scan));
export function getScan(id: string, userId: string): Scan | undefined { const row = db.prepare('SELECT data FROM scans WHERE id=? AND user_id=?').get(id, userId); return row ? JSON.parse(String(row.data)) : undefined; }
export function history(userId: string): Scan[] { return db.prepare('SELECT data FROM scans WHERE user_id=? ORDER BY created_at DESC LIMIT 200').all(userId).map(r => JSON.parse(String(r.data))); }
export function settings(userId: string): Settings { const row = db.prepare('SELECT data FROM settings WHERE user_id=?').get(userId); return { ...defaultSettings, ...(row ? JSON.parse(String(row.data)) : {}) }; }
export const saveSettings = (userId: string, value: Settings) => db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(userId, JSON.stringify(value));
export function deleteData(userId: string) { db.prepare('DELETE FROM scans WHERE user_id=?').run(userId); db.prepare('DELETE FROM settings WHERE user_id=?').run(userId); }
// Jobs are deliberately single-process; interrupted jobs must never remain "running".
for (const row of db.prepare('SELECT data FROM scans').all()) { const s: Scan = JSON.parse(String(row.data)); if (s.status === 'running' || s.status === 'queued') { s.status = 'failed'; s.error = 'Server restarted during the scan. Please run it again.'; saveScan(s); } }
