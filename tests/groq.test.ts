import test from 'node:test';
import assert from 'node:assert/strict';
import { assistDockerfile } from '../server/ai-config.ts';
import { analyze } from '../server/scanner.ts';

process.env.DATABASE_PATH = ':memory:';
process.env.DATABASE_URL = '';
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
const { buildApp } = await import('../server/index.ts');

test('Groq availability and Dockerfile requests use the Groq credential and preserve validation', async (t) => {
  const originalKey = process.env.GROQ_API_KEY;
  const originalModel = process.env.GROQ_MODEL;
  t.after(() => {
    if (originalKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.GROQ_MODEL; else process.env.GROQ_MODEL = originalModel;
  });
  const app = await buildApp();
  t.after(async () => { await app.close(); await (await import('../server/store.ts')).close(); });
  delete process.env.GROQ_API_KEY;
  assert.equal((await app.inject({ url: '/api/auth/config' })).json().ai, false);
  process.env.GROQ_API_KEY = 'groq-test-credential';
  delete process.env.GROQ_MODEL;
  assert.equal((await app.inject({ url: '/api/auth/config' })).json().ai, true);

  const baseline = 'FROM node:24 AS build\nWORKDIR /app\nFROM node:24 AS runtime\nWORKDIR /app\nUSER node\nCMD ["node", "index.js"]';
  let generated = baseline;
  let expectedModel = 'openai/gpt-oss-20b';
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls++;
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer groq-test-credential');
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, expectedModel);
    assert.deepEqual(body.response_format, { type: 'json_object' });
    return Response.json({ choices: [{ message: { content: JSON.stringify({ dockerfile: generated }) } }] });
  });
  const analysis = analyze({ 'package.json': '{"scripts":{"start":"node index.js"}}' });
  assert.match(await assistDockerfile(analysis, baseline), /AI-assisted draft/);
  expectedModel = 'openai/gpt-oss-120b';
  process.env.GROQ_MODEL = expectedModel;
  generated = baseline.replace('USER node', 'USER root');
  await assert.rejects(assistDockerfile(analysis, baseline), /baseline container rules/);
  assert.equal(calls, 2);
});
