# DeployDock

DeployDock connects repository inspection, security reporting, and deployment preparation in one application. The interface follows the supplied navy, cyan, and violet designs, with responsive layouts and an optional light theme.

## Deploy on Vercel, Render, and Neon

See [DEPLOYMENT.md](DEPLOYMENT.md) for the free-tier setup, exact environment variables, OAuth callback, and verification steps. Vercel serves the frontend and forwards `/api/*` to Render; Neon PostgreSQL preserves reports across Render restarts.

## Run locally

Requires Node.js 24.13 or later in the Node 24 line and npm. Dependencies are already installed in the delivered local folder.

```powershell
cd D:\DeployDock
# On a fresh checkout only:
npm ci --no-audit
Copy-Item .env.example .env
npm run dev
```

Do not replace an existing `.env` containing your credentials. Open **http://localhost:5173** and choose **Explore demo workspace**. No credentials are required for demo mode. Use `localhost`, matching `APP_URL`, rather than switching between hostnames during authentication.

The frontend runs on port 5173 and proxies API requests to port 3001. Stop the development process with Ctrl+C. `npm run build` creates the frontend production assets. `npm start` serves the API and built frontend from port 3001; when using this single-server local mode, set `APP_URL=http://localhost:3001`.

## Why this stack

| Layer | Choice | Reason |
| --- | --- | --- |
| Interface | React 19, TypeScript, Vite | Typed components, fast iteration, and a focused application UI without an unnecessary SSR layer |
| API | Fastify 5 and Node.js 24 | Streaming progress, concurrent network I/O, schema validation, and one language across the stack |
| Storage | Neon PostgreSQL; SQLite locally | Persistent hosted reports, with offline local development |
| Analysis | TypeScript parser, TOML parser, exact-version manifests, OSV | Inspect source structure and dependencies without executing repository code |
| Visualization | Recharts and Lucide | Responsive score charts and consistent interface icons |
| Exports | fflate and PDFKit | Server-generated ZIP packages and PDF reports |
| Delivery | Vercel frontend + Render Docker API | Separate static delivery and backend execution, using free provider domains |

A durable worker queue and shared sessions are required before using multiple API instances. PostgreSQL and Redis are already available as optional services in generated application packages.

## Connect GitHub

1. Create a GitHub OAuth App under GitHub Settings → Developer settings → OAuth Apps.
2. For development, use homepage `http://localhost:5173` and callback `http://localhost:5173/api/auth/callback`.
3. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in `.env` and restart the API.
4. Sign out of demo mode, then choose Continue with GitHub.

DeployDock requests `read:user repo`. GitHub's `repo` OAuth scope grants broader permissions than read-only access to private repositories; this application uses it only for reading repository data. It does not create commits, webhooks, or pull requests. For finer-grained organization permissions, migrate this integration to a GitHub App before a broader rollout.

Tokens stay in server memory behind opaque HTTP-only session cookies. Sessions expire after at most eight hours and are invalidated on server restart. OAuth state is one-time and expires after ten minutes. GitHub authorization can be revoked at https://github.com/settings/applications.

## Optional AI assistance (Groq)

Set `GROQ_API_KEY` and optionally `GROQ_MODEL` in `.env`, restart, then enable **AI-assisted recommendations and Dockerfiles** in Settings. This feature is off by default and never runs in the demo workspace.

Finding recommendations use redacted finding metadata. Dockerfile assistance uses runtime metadata and a generated baseline template. Source files, matched secrets, and GitHub tokens are not sent. AI output is a draft requiring human review; it is never executed. A failed request or invalid container baseline falls back to deterministic output. Check your provider account's data handling and billing settings before enabling it.

## Included workflows

- Landing page, GitHub sign-in, and explicitly labeled demo workspace.
- Searchable repository cards and list view, with language, visibility, and scan-state filters.
- Branch selection, queued scans, real-time SSE logs, background execution, and cancellation.
- Framework detection for common Node.js, Python, and Go applications.
- OSV lookups for resolved dependency versions, credential detection with more than 50 rules, Docker auditing, configuration checks, and basic project hygiene checks.
- Weighted scores, category/severity charts, finding details, advisory links, and persisted review state.
- Optional AI remediation and Dockerfile drafting with template fallback.
- Editable seven-file packages: Dockerfile, Compose, Nginx, Docker ignore rules, environment template, deployment script, and README.
- ZIP downloads, PDF reports, CSV history exports, and two-scan comparison.
- Saved scan preferences, dark/light/system appearance, connection status, and per-account data deletion.
- Production build, Dockerfile, Compose deployment, and GitHub Actions test/build workflow.

## Scan coverage and limits

The analyzer selects the shallowest supported application manifest. It does not perform a complete multi-application monorepo audit. npm `package-lock.json` versions 1–3, exact Python requirements, PEP 621 dependencies, Poetry lockfiles, and Go module versions are supported. pnpm and Yarn are recognized as package managers, but their lockfile graphs are not parsed in this version; unresolved ranges are explicitly reported.

Files are fetched at a fixed Git commit, with eight concurrent fetches. Limits are 300 candidate files, 2 MB per file, 20 MB of source, 500 resolved dependency versions, and three minutes per scan. Binary/build/vendor directories are skipped. GitHub repository listing currently caps at 2,000 repositories. Partial fetches, unresolved versions, disabled checks, OSV failures, and truncated results appear as coverage warnings. Scans can exceed the brief's 30-second target depending on repository size and external API latency; that target has not been established by a benchmark.

The job runner defaults to one simultaneous job (`MAX_CONCURRENT_SCANS`, configurable from 1 to 10), three active/queued jobs per account, and a bounded waiting queue. It is an in-process queue, not a durable distributed worker system. Restarting marks interrupted scans as failed so users can retry.

Secret detection is heuristic: review potential false positives. A matched credential is never copied into a finding. Source content is released after analysis; only redacted reports and metadata are persisted. Static checks do not prove exploitability or certify an application as secure. There is no automatic PR creation, CI gate enforcement, container-image scanning, Kubernetes provisioning, or automatic deployment.

## Scoring

Category weights are dependencies 35%, secrets 25%, configuration 20%, Docker 10%, and best practices 10%. Each category starts at 100; critical, high, medium, and low findings subtract 35, 20, 9, and 3 points respectively, with a minimum of zero. The rounded weighted sum is the overall score. Grades are A ≥90, B ≥80, C ≥70, D ≥60, otherwise F. Reviewing a finding does not change the score; fix the underlying issue and rescan.

## Generated packages

Generation supports Node.js, Python, and Go. Review inferred start commands, build targets, health probes, system packages, writable directories, dependency constraints, and migrations. A Vite app is served by an unprivileged Nginx container on port 8080. Framework-specific tuning may still be required, especially for Django, custom Go layouts, and server-rendered Next.js apps. Generated artifacts are not built or deployed automatically.

The package README explains placement. The exported `Dockerfile` is installed as `Dockerfile.deploydock` in the detected application build context; Compose remains in the repository root. Optional databases use named volumes. The gateway binds to loopback by default. Configure TLS before exposing traffic publicly. Review the Redis authentication assumptions described in the generated README.

## Deploy the platform with Docker

1. Start Docker Desktop or a Linux Docker engine.
2. Create `.env` from `.env.example` and set:

```dotenv
APP_URL=https://deploydock.your-domain.example
DEPLOYDOCK_DOMAIN=deploydock.your-domain.example
DATABASE_URL=your-neon-postgresql-connection-string
GITHUB_CLIENT_ID=your-oauth-client-id
GITHUB_CLIENT_SECRET=your-oauth-client-secret
ENABLE_DEMO=false
```

3. Point the domain to your server and make ports 80 and 443 available. Set the GitHub OAuth callback to `https://deploydock.your-domain.example/api/auth/callback`.
4. Run `docker compose up --build -d`.
5. Check `docker compose ps` and `docker compose logs app gateway`.

Caddy handles HTTPS. The app refuses `NODE_ENV=production` with an HTTP `APP_URL`. The Compose definition sets production mode, limits resources, and drops application capabilities. Production requires PostgreSQL through DATABASE_URL. Local development Compose can still use its SQLite volume. Do not run multiple replicas against this deployment's local state. Add monitoring, restore drills, durable jobs, and operational review before a public service launch.

## Verification

```powershell
npm run check
npm test
npm run build
docker compose config --quiet
```

Tests cover exact dependency resolution, Python parsing, monorepo context selection, credential redaction, final-stage Docker checks, CVSS severity mapping, weighted scores, generated package options, authentication, CSRF, account isolation, exports, persisted edits, and scan cancellation. Demo browser checks exercise sign-in, a complete scan, the security report, generation, and package preparation.

The cloud-deployment update passed 18 tests, including API flows against a temporary PostgreSQL 17 database, SQLite compatibility, ownership checks, restart recovery, Groq request mocking, and Vercel routing. The frontend and Vercel deployment artifact built successfully. The backend Docker build reached dependency installation but was blocked by Docker Desktop's read-only build storage (`metadata_v2.db`), so the container build is not yet verified. Live Neon, Render, Vercel, GitHub OAuth, and Groq requests still require account setup. The installed dependency advisory response previously flagged a static-file-serving dependency chain; that chain was removed and replaced by an in-memory allowlist of build assets. A separate fresh registry audit was not authorized by the environment's automatic approval review.

## Layout

```text
src/                 React pages, shared UI, responsive styles
server/index.ts      API, OAuth, sessions, queue, SSE, exports
server/scanner.ts    Framework/dependency parsing and security rules
server/github.ts     Bounded GitHub fetcher and provider requests
server/templates.ts Deterministic deployment templates
server/ai-config.ts Optional Dockerfile drafting
server/store.ts      PostgreSQL/SQLite persistence and restart recovery
shared/types.ts      Shared contracts and scoring weights
scripts/             Vercel build artifact and routing generation
DEPLOYMENT.md        Render + Neon + Vercel setup
render.yaml          Free Render backend blueprint
vercel.json          Vercel build configuration
tests/               Scanner, API, storage, and routing coverage
data/                Local database (ignored by Git)
```

API routes follow the supplied specification, with additional endpoints for scan cancellation, finding review, saved configuration edits, preferences, and account data deletion. Mutable API requests require the `X-DeployDock: 1` header and a matching origin when an Origin header is present. There is no cross-origin API access enabled.

## References

- GitHub OAuth flow: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps
- OSV API: https://google.github.io/osv.dev/api/
- Fastify documentation: https://fastify.dev/docs/latest/


Groq setup: create a key at https://console.groq.com/keys and set GROQ_API_KEY in .env. The default GROQ_MODEL is openai/gpt-oss-20b, hosted by Groq. Rebuild the local Docker app with: docker compose -f compose.local.yml up -d --build. Then enable AI assistance in Settings; demo scans do not call AI services.
