import { mkdir, cp, writeFile } from 'node:fs/promises';
import { vercelConfig } from './vercel-config.mjs';

const config = vercelConfig(process.env.RENDER_BACKEND_URL);
await mkdir('.vercel/output', { recursive: true });
await cp('dist', '.vercel/output/static', { recursive: true, force: true });
await writeFile('.vercel/output/config.json', JSON.stringify(config, null, 2) + '\n');
console.log('Vercel static frontend and Render API proxy prepared.');
