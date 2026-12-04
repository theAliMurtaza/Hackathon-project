import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createStore } from '../server/store.ts';
import { defaultSettings, type Scan } from '../shared/types.ts';

for (const backend of ['sqlite', 'postgresql'] as const) {
  test(`${backend}: reports, ownership, preferences, restart recovery, and deletion`, { skip: backend === 'postgresql' && !process.env.TEST_DATABASE_URL }, async t => {
    // TEST_DATABASE_URL must point to a dedicated test database, never a live Neon project.
    const store = await createStore(backend === 'sqlite' ? { path: ':memory:' } : { databaseUrl: process.env.TEST_DATABASE_URL });
    const userId = `test-${randomUUID()}`, other = `test-${randomUUID()}`;
    t.after(async () => { await store.deleteData(userId); await store.deleteData(other); await store.close(); });
    const scan: Scan = { id: randomUUID(), userId, repo: 'test/repo', branch: 'main', status: 'queued', progress: 0, stage: 'Queued', logs: [], createdAt: new Date().toISOString(), demo: false, findings: [], warnings: [] };
    assert.deepEqual(await store.settings(userId), defaultSettings);
    await store.saveScan(scan);
    assert.deepEqual(await store.getScan(scan.id, userId), scan);
    assert.equal(await store.getScan(scan.id, other), undefined);
    assert.deepEqual(await store.history(other), []);
    await store.saveScan({ ...scan, userId: other, repo: 'not/the-owner' });
    assert.equal((await store.getScan(scan.id, userId))?.repo, 'test/repo');
    await store.saveSettings(userId, { ...defaultSettings, name: 'Database test', aiEnabled: true });
    assert.equal((await store.settings(userId)).name, 'Database test');
    await store.recoverInterrupted();
    assert.equal((await store.getScan(scan.id, userId))?.status, 'failed');
    const completed = { ...scan, status: 'completed' as const, progress: 100, configs: { Dockerfile: 'FROM node:24' } };
    await store.saveScan(completed);
    await store.recoverInterrupted();
    assert.deepEqual(await store.getScan(scan.id, userId), completed);
    assert.equal((await store.history(userId)).length, 1);
    await store.deleteData(userId);
    assert.deepEqual(await store.history(userId), []);
    assert.deepEqual(await store.settings(userId), defaultSettings);
  });
}

test('production cannot silently use ephemeral SQLite', async () => {
  await assert.rejects(createStore({ production: true }), /DATABASE_URL is required/);
  await assert.rejects(createStore({ databaseUrl: 'https://example.test' }), /PostgreSQL connection string/);
});
