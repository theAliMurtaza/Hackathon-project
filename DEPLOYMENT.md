# Free-tier deployment: Vercel + Render + Neon

The frontend is static on Vercel. Vercel forwards `/api/*` to one Render web service, which stores reports, generated configurations, and preferences in Neon PostgreSQL. Groq requests run on Render. No database or AI credentials belong in the frontend.

```text
Browser -> Vercel frontend
             /api/* -> Render Fastify API -> Neon PostgreSQL
                                         -> GitHub / OSV / Groq
```

Use the same GitHub repository for Render and Vercel. Push these deployment changes before importing it. Select only the Free/Hobby plans described below; no paid disk or paid Render database is needed.

## 1. Create Neon PostgreSQL

1. Create a project on [Neon Free](https://neon.com/pricing). Choose a region near your Render region.
2. Open **Connect**, select your database and role, and enable connection pooling.
3. Copy the pooled PostgreSQL connection string. It resembles:

   ```text
   postgresql://USER:PASSWORD@ep-EXAMPLE-pooler.REGION.aws.neon.tech/neondb?sslmode=require
   ```

4. Save this as `DATABASE_URL` in Render's environment settings. Keep the real value out of Git and chat.

Tables and indexes are created automatically when the backend starts. The application verifies the database's TLS certificate and uses a pool of at most three connections. It does not need Neon's Data API, an ORM, or a paid database. Local SQLite files are preserved on your computer and are not automatically uploaded to Neon; the cloud workspace initially starts empty.

## 2. Create the Render backend

Use **New > Blueprint** and connect this repository. Render reads `render.yaml`, which explicitly selects a **free** Docker web service and no persistent disk. Alternatively, create a Web Service manually with:

| Setting | Value |
| --- | --- |
| Runtime | Docker |
| Dockerfile | `./Dockerfile.api` |
| Instance type | Free |
| Instances | 1 |
| Health check | `/api/health` |

Set these environment variables on **Render**, never Vercel:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Neon pooled connection string |
| `APP_URL` | Your canonical frontend origin, e.g. `https://YOUR-PROJECT.vercel.app` |
| `NODE_ENV` | `production` |
| `HOST` | `0.0.0.0` |
| `SERVE_FRONTEND` | `false` |
| `MAX_CONCURRENT_SCANS` | `1` |
| `ENABLE_DEMO` | `false`; temporarily use `true` for smoke testing |
| `GITHUB_CLIENT_ID` | Your GitHub OAuth App client ID |
| `GITHUB_CLIENT_SECRET` | Its client secret |
| `GROQ_API_KEY` | Your Groq key, or leave unset to disable AI |
| `GROQ_MODEL` | `openai/gpt-oss-20b` |

Render supplies `PORT`; the API and Docker health check both honor it. Do not deploy `compose.yml` or Caddy on Render. The platform supplies HTTPS.

If the Vercel URL is not known yet, enter the intended HTTPS frontend origin in `APP_URL` during setup, then correct it after step 3, before testing login. Redeploy Render whenever this value changes.

Once deployed, record the actual Render URL shown in its dashboard. Opening `https://YOUR-SERVICE.onrender.com/api/health` should return `status: "ok"` and `database: "postgresql"`. The Render root URL has no frontend; use the Vercel URL to open the app.

## 3. Create the Vercel frontend

1. Import the same GitHub repository into Vercel on the **Hobby** plan.
2. Keep the repository root as the root directory. Choose **Other** for the framework. `vercel.json` already configures this.
3. The install command is `npm ci --no-audit --no-fund`. The build command is `npm run build:vercel`.
4. Leave the output-directory override disabled. The script produces Vercel's standard `.vercel/output` Build Output API artifact, including static assets and routing.
5. Set the following environment variable for Production:

   ```dotenv
   RENDER_BACKEND_URL=https://YOUR-ACTUAL-SERVICE.onrender.com
   ```

   Use the Render origin only: no `/api` suffix, credentials, query parameters, or trailing path. This is a public service URL, not a secret. No `VITE_*` secret or database variable is needed.

6. Deploy. Record the canonical `https://YOUR-PROJECT.vercel.app` address. Set Render's `APP_URL` to this exact origin and redeploy Render.

API routes take priority over the React SPA fallback. API responses are never cached. Login, PDF/ZIP downloads, and live scan events all use the frontend's `/api` URLs, so browser cookies remain first-party. You do not need cross-site cookie settings or CORS wildcards.

Use the canonical production Vercel URL for login, not an individual deployment/preview URL. Preview builds can set `RENDER_BACKEND_URL` to a separate staging backend; they must not share production OAuth settings or data unintentionally. Changing `RENDER_BACKEND_URL` requires rebuilding/redeploying Vercel.

## 4. Configure GitHub OAuth and Groq

Create a dedicated production [GitHub OAuth App](https://github.com/settings/applications/new):

| Field | Value |
| --- | --- |
| Homepage URL | `https://YOUR-PROJECT.vercel.app` |
| Authorization callback URL | `https://YOUR-PROJECT.vercel.app/api/auth/callback` |

The callback belongs to **Vercel**, which forwards it to Render. Keep the local OAuth App separate if you still use localhost. Add the production client ID and client secret to Render, then redeploy it.

Create your Groq key at [Groq Console](https://console.groq.com/keys) and add it as `GROQ_API_KEY` on Render. An `OPENAI_API_KEY` variable is not used. Then sign in with GitHub and enable **AI-assisted recommendations and Dockerfiles** in Settings. Demo scans intentionally do not call Groq.

## 5. Verify the deployment

1. Visit both the Render health URL and `https://YOUR-PROJECT.vercel.app/api/health`. Both should return JSON, not the frontend HTML.
2. Open the Vercel homepage and refresh `/login` directly; both should render correctly.
3. Sign in with GitHub and confirm you return to the canonical Vercel domain.
4. Scan a small repository. Verify live progress, a completed report, and a ZIP/PDF download.
5. Change a setting, restart the Render service, sign in again, and check that the report and setting remain. Login sessions are intentionally held in memory and reset on restart.
6. If you enabled demo mode for testing, disable it again for the public deployment. No uptime-pinging service is required.

## Free-tier behavior

- Render can sleep after 15 minutes without inbound traffic. The first request can take about a minute to wake it. Retry after it wakes if Vercel's proxy times out. Static frontend pages remain available on Vercel.
- Reports and settings remain in Neon when Render sleeps, restarts, or redeploys. There is no production SQLite fallback.
- GitHub sessions and OAuth state remain in server memory. Users sign in again after a restart. Queued/running scans interrupted by a restart are marked failed on the next boot and must be retried; they are not silently resumed.
- Keep one backend instance. The in-process queue is limited to one active scan by default. A durable distributed queue and persistent sessions would be separate future changes.
- Neon and Groq enforce their free compute/storage and API quotas. Groq failures fall back to rule-based recommendations. Free plans do not guarantee uninterrupted availability.
- Use the free provider domains. Keep the accounts on their free plans and review their current usage dashboards before changing billing settings.

## Local development and checks

With `DATABASE_URL` blank, development still uses SQLite. With a development PostgreSQL URL set, it uses PostgreSQL. Remote database connections always verify TLS; loopback PostgreSQL is allowed without TLS for local tests only.

```powershell
npm run check
npm test
npm run build

# Validate the frontend deployment artifact using your actual public Render URL:
$env:RENDER_BACKEND_URL = 'https://YOUR-SERVICE.onrender.com'
npm run build:vercel
```

The PostgreSQL integration tests are enabled by `TEST_DATABASE_URL`, which must point to a dedicated test database. They modify test records and perform startup recovery. Never point it at your production Neon database. CI provisions an isolated PostgreSQL service for this test.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Backend fails with `DATABASE_URL is required` | Add the Neon URL to Render, not Vercel. |
| Frontend build asks for `RENDER_BACKEND_URL` | Add the Render origin to the Vercel build environment and redeploy. |
| `/api/health` returns HTML | Ensure Vercel uses `build:vercel` with Other framework and no output override; inspect `.vercel/output/config.json`. |
| Login loops or requests return 403 | `APP_URL`, the canonical Vercel URL, and GitHub callback must match; use HTTPS. |
| First API request times out | Wait for Render to wake, verify its direct health URL, then retry. |
| Groq says unconfigured | Add `GROQ_API_KEY` to Render and restart; the older OpenAI variable is ignored. |
| Reports disappear | Confirm health reports `postgresql`, and that the same Neon branch/database URL is used after redeploy. |

References: [Render Free](https://render.com/docs/free), [Render Blueprints](https://render.com/docs/blueprint-spec), [Neon connections](https://neon.com/docs/connect/connect-from-any-app), [Vercel Build Output API](https://vercel.com/docs/build-output-api), [Vercel rewrites](https://vercel.com/docs/rewrites).
