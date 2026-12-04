import test from 'node:test';
import assert from 'node:assert/strict';
import { vercelConfig } from '../scripts/vercel-config.mjs';

test('Vercel routes API requests before SPA fallback and never embeds server credentials', () => {
  const config = vercelConfig('https://deploydock-example.onrender.com/');
  const api = config.routes.findIndex(route => route.src === '/api/(.*)');
  const filesystem = config.routes.findIndex(route => route.handle === 'filesystem');
  assert.ok(api < filesystem);
  assert.equal(config.routes[api].dest, 'https://deploydock-example.onrender.com/api/$1');
  assert.equal(config.routes[api].headers['Cache-Control'], 'no-store');
  assert.equal(config.routes.at(-1).dest, '/index.html');
  assert.equal(config.routes.find(route => route.src === '/assets/(.*)').status, 404);
  assert.throws(() => vercelConfig(), /RENDER_BACKEND_URL/);
  for (const value of ['http://example.test', 'https://example.test/api', 'https://user:secret@example.test', 'https://example.test?secret=x']) {
    assert.throws(() => vercelConfig(value), /HTTPS origin/);
  }
});
