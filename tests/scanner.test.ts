import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, inspect, score, cvssSeverity, secretRules, vulnerabilities } from '../server/scanner.ts';
import { assistDockerfile } from '../server/ai-config.ts';
import { defaultSettings } from '../shared/types.ts';
import { generateConfigs } from '../server/templates.ts';
import { demoFiles } from '../server/demo.ts';
import type { Scan } from '../shared/types.ts';

test('lockfile resolves direct and transitive versions; ranges are not guessed', () => {
  const files = { 'package.json': JSON.stringify({ dependencies: { express: '^4.17.0' } }), 'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'test' }, 'node_modules/express': { version: '4.17.1' }, 'node_modules/express/node_modules/qs': { version: '6.7.0' } } }) };
  const result = analyze(files); assert.equal(result.framework, 'Express'); assert.equal(result.dependencies.length, 2); assert.equal(result.dependencies[1].name, 'qs'); assert.equal(result.unresolved, 0);
  const unlocked = analyze({ 'package.json': files['package.json'] }); assert.equal(unlocked.dependencies.length, 0); assert.equal(unlocked.unresolved, 1);
});
test('Python and Poetry manifests preserve exact versions', () => {
  const result = analyze({ 'pyproject.toml': '[tool.poetry.dependencies]\npython = "^3.12"\nfastapi = "^0.110"\n', 'poetry.lock': '[[package]]\nname = "fastapi"\nversion = "0.110.0"\n' });
  assert.equal(result.framework, 'FastAPI'); assert.equal(result.packageManager, 'Poetry'); assert.equal(result.dependencies[0].version, '0.110.0'); assert.equal(result.unresolved, 0);
});
test('monorepo selects a shallow application context and counts source imports', () => {
  const result = analyze({ 'apps/web/package.json': '{"dependencies":{"react":"19.2.0","vite":"7.2.2"}}', 'apps/web/src/app.ts': 'import React from "react"; export { React };' });
  assert.equal(result.root, 'apps/web/'); assert.equal(result.framework, 'Vite / React'); assert.equal(result.sourceModules, 2);
});
test('secret findings never persist the matching value; templates do not trigger generic secrets', () => {
  const secret = 'inertTestingValueAbc12345';
  const findings = inspect({ 'config.py': `API_KEY = "${secret}"`, '.env.example': 'PASSWORD=REPLACE_WITH_SECRET\nJWT_SECRET=your_secret_here\n', '.gitignore': '.env\n', 'README.md': '# App', 'tests/test_app.py': '' }, defaultSettings);
  assert.ok(secretRules.length >= 50); assert.equal(findings.filter(f => f.category === 'secrets').length, 1); assert.equal(findings[0].line, 1); assert.ok(!JSON.stringify(findings).includes(secret));
});
test('Docker checks use the final stage user and detect floating tags', () => {
  const clean = inspect({ Dockerfile: 'FROM node:24 AS builder\nUSER root\nFROM node:24-slim\nUSER node\nHEALTHCHECK CMD true\n' }, { ...defaultSettings, scanSecrets: false, scanConfiguration: false, scanPractices: false }); assert.equal(clean.length, 0);
  const root = inspect({ Dockerfile: 'FROM node:latest\nUSER node\nUSER 0\n' }, { ...defaultSettings, scanSecrets: false, scanConfiguration: false, scanPractices: false }); assert.ok(root.some(f => f.title.includes('root'))); assert.ok(root.some(f => f.title.includes('Unpinned')));
});
test('CVSS 3 scoring distinguishes known high and critical vectors', () => {
  assert.equal(cvssSeverity('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H'), 'critical');
  assert.equal(cvssSeverity('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H'), 'high');
});
test('weighted scoring is bounded and review state cannot erase risk', () => {
  const findings = inspect({ 'config.py': 'PASSWORD="inertTestingSecret123456"\n' }, defaultSettings); const initial = score(findings); findings.forEach(f => f.reviewed = true); assert.deepEqual(score(findings), initial); assert.equal(score([]).score, 100); assert.ok(score(Array.from({ length: 20 }, () => findings[0])).score >= 0);
});
test('generated package honors services, port and monorepo context without persisting credentials', () => {
  const analysis = analyze(demoFiles('careloop-api')); analysis.root = 'apps/api/';
  const scan = { repo: 'owner/app', branch: 'main', analysis, score: 72, findings: [], warnings: [], demo: true } as unknown as Scan;
  const configs = generateConfigs(scan, { environment: 'staging', port: 8081, database: true, cache: false });
  assert.equal(Object.keys(configs).length, 7); assert.match(configs['docker-compose.yml'], /context: "apps\/api\/"/); assert.match(configs['docker-compose.yml'], /POSTGRES_PASSWORD:\?/); assert.doesNotMatch(configs['docker-compose.yml'], /  cache:/); assert.match(configs['nginx.conf'], /app:8081/); assert.match(configs.Dockerfile, /USER 10001:10001/); assert.match(configs['README.md'], /apps\/api\/Dockerfile.deploydock/);
});

test('wildcard versions are not treated as resolved dependencies', () => {
  const result = analyze({ 'package.json': '{"dependencies":{"express":"4.17.x","react":"*","vite":"^7.2.0"}}' });
  assert.equal(result.dependencies.length, 0); assert.equal(result.unresolved, 3);
});
test('Python project metadata can generate a package without requirements.txt', () => {
  const analysis = analyze({ 'pyproject.toml': '[project]\nname="api"\nversion="1.0.0"\ndependencies=["fastapi==0.110.0"]' });
  const scan = { repo: 'owner/api', branch: 'main', analysis, score: 100, findings: [], warnings: [], demo: true } as unknown as Scan;
  const configs = generateConfigs(scan, { environment: 'staging', port: 8000, database: false, cache: false });
  assert.doesNotMatch(configs.Dockerfile, /COPY requirements.txt/); assert.match(configs.Dockerfile, /--prefix=\/install \./);
});
test('OSV advisories preserve affected-package fixes and provider failure is explicit', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => new Response(JSON.stringify(String(url).endsWith('querybatch') ? { results: [{ vulns: [{ id: 'TEST-ADVISORY' }] }] } : { id: 'TEST-ADVISORY', summary: 'Test vulnerability', database_specific: { severity: 'HIGH' }, affected: [{ package: { name: 'express', ecosystem: 'npm' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '4.19.2' }] }] }] }), { status: 200 });
    const dependencies = [{ name: 'express', version: '4.17.1', ecosystem: 'npm', file: 'package-lock.json' }];
    const result = await vulnerabilities(dependencies, new AbortController().signal);
    assert.equal(result.findings.length, 1); assert.equal(result.findings[0].severity, 'high'); assert.equal(result.findings[0].fixed, '4.19.2'); assert.equal(result.warnings.length, 0);
    globalThis.fetch = async () => { throw new Error('Offline'); };
    const partial = await vulnerabilities(dependencies, new AbortController().signal); assert.equal(partial.findings.length, 0); assert.match(partial.warnings[0], /incomplete/);
  } finally { globalThis.fetch = original; }
});
test('AI Dockerfile output must retain explicit non-root final-stage baseline', async () => {
  const original = globalThis.fetch;
  const analysis = analyze(demoFiles('careloop-api'));
  const response = (dockerfile: string) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ dockerfile }) } }] }), { status: 200 });
  try {
    globalThis.fetch = async () => response('FROM node:24 AS builder\nWORKDIR /app\nFROM node:24-slim\nCOPY --from=builder /app /app\nUSER root\n');
    await assert.rejects(() => assistDockerfile(analysis, '# baseline'), /baseline/);
    globalThis.fetch = async () => response('FROM node:24 AS builder\nWORKDIR /app\nFROM node:24-slim\nCOPY --from=builder /app /app\nUSER node\n');
    assert.match(await assistDockerfile(analysis, '# baseline'), /^# AI-assisted draft/);
  } finally { globalThis.fetch = original; }
});
