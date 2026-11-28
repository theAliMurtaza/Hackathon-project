import { createHash } from 'node:crypto';
import ts from 'typescript';
import TOML from '@iarna/toml';
import type { Analysis, Category, Dependency, Finding, Settings, Severity } from '../shared/types.ts';
import { weights } from '../shared/types.ts';
import { requestJson } from './github.ts';

export function analyze(files: Record<string, string>): Analysis {
  const names = Object.keys(files);
  const manifest = names.filter(n => /(^|\/)(package\.json|pyproject\.toml|requirements\.txt|go\.mod)$/.test(n)).sort((a, b) => a.split('/').length - b.split('/').length)[0];
  const root = manifest?.includes('/') ? manifest.slice(0, manifest.lastIndexOf('/') + 1) : '';
  const at = (name: string) => files[root + name];
  const dependencies: Dependency[] = []; let unresolved = 0;
  const add = (name: string, version: unknown, ecosystem: string, file: string) => {
    const value = String(version);
    if (/^v?\d+\.\d+(?:\.\d+)?(?:(?:[-+][a-zA-Z0-9._-]+)|(?:(?:a|b|rc|post|dev)\d+))?$/.test(value)) dependencies.push({ name, version: value.replace(/^v/, ''), ecosystem, file }); else unresolved++;
  };
  let framework = 'Unknown', language = 'Unknown', runtime = 'Unspecified', packageManager = 'Unknown', port = 3000, entry = 'src/index.js', hasBuild = false, hasStart = false;
  const declared: string[] = [];
  if (at('package.json')) {
    const p = JSON.parse(at('package.json'));
    const deps = { ...p.dependencies, ...p.devDependencies }; declared.push(...Object.keys(deps));
    language = deps.typescript ? 'TypeScript' : 'JavaScript'; runtime = 'Node.js 24';
    packageManager = at('pnpm-lock.yaml') ? 'pnpm' : at('yarn.lock') ? 'Yarn' : 'npm';
    framework = deps.next ? 'Next.js' : deps.vite ? 'Vite / React' : deps.fastify ? 'Fastify' : deps.express ? 'Express' : 'Node.js';
    hasBuild = Boolean(p.scripts?.build); hasStart = Boolean(p.scripts?.start); entry = p.main || 'src/index.js';
    if (at('package-lock.json')) {
      const lock = JSON.parse(at('package-lock.json'));
      if (lock.packages) for (const [path, d] of Object.entries<any>(lock.packages)) { if (path && d.version) add(d.name || path.split('node_modules/').pop(), d.version, 'npm', root + 'package-lock.json'); }
      else { const walk = (ds: any) => { for (const [name, d] of Object.entries<any>(ds || {})) { if (d.version) add(name, d.version, 'npm', root + 'package-lock.json'); walk(d.dependencies); } }; walk(lock.dependencies); }
    } else for (const [name, v] of Object.entries(deps)) add(name, v, 'npm', root + 'package.json');
  } else if (at('pyproject.toml') || at('requirements.txt')) {
    language = 'Python'; runtime = 'Python 3.12'; packageManager = at('poetry.lock') ? 'Poetry' : 'pip'; port = 8000;
    let py: any = {}; if (at('pyproject.toml')) py = TOML.parse(at('pyproject.toml'));
    const reqs = [...(at('requirements.txt') || '').split('\n'), ...(py.project?.dependencies || [])];
    const poetry = py.tool?.poetry?.dependencies || {};
    for (const [name, version] of Object.entries<any>(poetry)) if (name !== 'python') { declared.push(name); if (!at('poetry.lock')) add(name, typeof version === 'object' ? version.version : version, 'PyPI', root + 'pyproject.toml'); }
    for (const r of reqs) {
      const exact = r.match(/^\s*([\w.-]+)(?:\[[^\]]+\])?==([\w.+-]+)/);
      const name = r.match(/^\s*([\w.-]+)/)?.[1]; if (name) declared.push(name);
      if (exact) add(exact[1], exact[2], 'PyPI', root + (at('requirements.txt') ? 'requirements.txt' : 'pyproject.toml')); else if (name) unresolved++;
    }
    if (at('poetry.lock')) { const lock: any = TOML.parse(at('poetry.lock')); for (const d of lock.package || []) add(d.name, d.version, 'PyPI', root + 'poetry.lock'); }
    framework = declared.includes('fastapi') ? 'FastAPI' : declared.includes('django') ? 'Django' : declared.includes('flask') ? 'Flask' : 'Python';
    const main = names.find(n => n.startsWith(root) && /(^|\/)(main|app)\.py$/.test(n)); entry = main ? main.slice(root.length).replace(/\.py$/, '').replaceAll('/', '.') + ':app' : 'main:app';
  } else if (at('go.mod')) {
    language = 'Go'; framework = 'Go'; runtime = 'Go'; packageManager = 'Go modules'; port = 8080;
    for (const m of at('go.mod').matchAll(/^\s*(?:require\s+)?([\w./-]+)\s+v([\w.+-]+)/gm)) add(m[1], m[2], 'Go', root + 'go.mod');
  }
  let sourceModules = 0;
  for (const [path, content] of Object.entries(files)) if (/\.[cm]?[jt]sx?$/.test(path)) { const node = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, false); sourceModules += node.statements.filter(s => ts.isImportDeclaration(s) || ts.isExportDeclaration(s)).length; }
  const all = [...declared, ...dependencies.map(d => d.name)];
  return { framework, language, runtime, packageManager, port, entry, hasBuild, hasStart, hasRequirements: Boolean(at('requirements.txt')), root, dependencies: [...new Map(dependencies.map(d => [`${d.ecosystem}:${d.name}@${d.version}`, d])).values()], unresolved, files: names.length, sourceModules, database: all.some(n => /^(pg|postgres|psycopg|psycopg2|sqlalchemy|@prisma\/client|django)/.test(n)), cache: all.some(n => /^(redis|ioredis)/.test(n)) };
}

type Rule = { name: string; pattern: RegExp };
export const secretRules: Rule[] = [
  { name: 'AWS access key', pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { name: 'GitHub token', pattern: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g },
  { name: 'GitHub fine-grained token', pattern: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g },
  { name: 'Stripe secret key', pattern: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/g },
  { name: 'OpenAI API key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/g },
  { name: 'Slack token', pattern: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g },
  { name: 'Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'Private key', pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g },
  { name: 'Database credentials', pattern: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@]+:[^\s@]{6,}@/g },
  { name: 'JWT token', pattern: /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\b/g },
  { name: 'SendGrid API key', pattern: /\bSG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/g },
  { name: 'npm access token', pattern: /\bnpm_[A-Za-z0-9]{30,}\b/g },
  ...['api_key','api_secret','access_token','auth_token','client_secret','secret_key','private_key','password','passwd','db_password','database_password','jwt_secret','session_secret','cookie_secret','encryption_key','aws_secret_access_key','azure_client_secret','azure_storage_key','gcp_private_key','github_token','gitlab_token','bitbucket_token','stripe_secret_key','paypal_client_secret','twilio_auth_token','sendgrid_api_key','mailgun_api_key','mailchimp_api_key','slack_token','discord_token','telegram_bot_token','firebase_api_key','supabase_service_role_key','openai_api_key','anthropic_api_key','huggingface_token','docker_password','npm_token','pypi_token','digitalocean_token','cloudflare_api_token','vercel_token','netlify_token','sentry_auth_token','datadog_api_key','new_relic_license_key','shopify_access_token','square_access_token','algolia_admin_key','redis_password'].map(name => ({ name: name.replaceAll('_', ' '), pattern: new RegExp(`\\b${name}\\b["']?\\s*[:=]\\s*["']?([^\\s"'\x60;,#]{8,})`, 'gi') }))
];
const placeholder = /^(?:\$|<|\{|process\.|os\.|env\.|example|changeme|change_me|replace|your[_-]|test[_-]|dummy|placeholder|x{6,}|\*{4,})/i;
const finding = (category: Category, severity: Severity, title: string, file: string, description: string, recommendation: string, line?: number): Finding => ({ id: createHash('sha256').update(`${category}:${title}:${file}:${line || ''}`).digest('hex').slice(0, 16), category, severity, title, file, description, recommendation, line });
export function inspect(files: Record<string, string>, preferences: Settings): Finding[] {
  const result: Finding[] = [];
  for (const [path, content] of Object.entries(files)) {
    if (preferences.scanSecrets && !/(?:package-lock\.json|poetry\.lock|yarn\.lock|pnpm-lock\.yaml)$/.test(path)) {
      const seen = new Set<number>();
      for (const rule of secretRules) {
        rule.pattern.lastIndex = 0;
        for (const match of content.matchAll(rule.pattern)) {
          if (placeholder.test(match[1] || match[0])) continue;
          const line = content.slice(0, match.index).split('\n').length;
          if (seen.has(line)) continue; seen.add(line);
          result.push(finding('secrets', 'critical', `Possible exposed ${rule.name}`, path, 'A credential-shaped value was detected. The value has been redacted and is not stored in this report. Confirm whether it is active.', 'Revoke and rotate the credential, remove it from source and Git history, and inject its replacement through your secret manager.', line));
        }
      }
    }
    if (preferences.scanDocker && /(^|\/)Dockerfile(?:\.[\w-]+)?$/.test(path)) {
      const lines = content.split('\n');
      const lastFrom = lines.map((l, i) => /^\s*FROM\s/i.test(l) ? i : -1).filter(n => n >= 0).at(-1) || 0;
      const users = lines.slice(lastFrom).filter(l => /^\s*USER\s/i.test(l));
      if (!users.length || /^\s*USER\s+(?:root|0)(?:\s|:|$)/i.test(users.at(-1)!)) result.push(finding('docker', 'high', 'Container runs as root', path, 'The final image does not explicitly select a non-root user.', 'Create a dedicated unprivileged user and set USER before CMD.'));
      for (let i = 0; i < lines.length; i++) if (/^\s*FROM\s+(?!scratch\b)[^\s]+/i.test(lines[i])) {
        const image = lines[i].trim().split(/\s+/)[1]; if (!image.includes(':') && !image.includes('@') || /:latest$/.test(image)) result.push(finding('docker', 'medium', 'Unpinned container base image', path, 'A floating image reference can change between builds.', 'Use a supported version tag, then pin its verified digest for reproducible releases.', i + 1));
      }
      if (!/^\s*HEALTHCHECK\s/im.test(content)) result.push(finding('docker', 'low', 'Container health check is missing', path, 'The image does not define an application health probe.', 'Add a HEALTHCHECK that exercises an application readiness endpoint.'));
    }
    if (preferences.scanConfiguration && /\.(?:[jt]sx?|py|ya?ml|env|conf)$/.test(path)) {
      if (/\bDEBUG\s*[:=]\s*(?:True|true|1)\b/.test(content)) result.push(finding('configuration', 'high', 'Debug mode enabled', path, 'Debug output can disclose internal application details.', 'Disable debug mode in production and read the flag from the environment.'));
      if (/allow_origins\s*=\s*\[\s*["']\*["']|origin\s*:\s*["']\*["']/.test(content)) result.push(finding('configuration', 'medium', 'Permissive cross-origin policy', path, 'The application permits requests from any origin.', 'Allow only the origins used by your production frontend.'));
    }
  }
  if (preferences.scanConfiguration) {
    const ignore = files['.gitignore'] || '';
    if (!/(^|\n)\s*(?:\*\.)?\.?(?:env|env\*)\s*(\n|$)/.test(ignore) && !ignore.includes('.env')) result.push(finding('configuration', 'medium', 'Environment files are not excluded', '.gitignore', 'The root ignore file does not exclude environment secrets.', 'Add .env and .env.* to .gitignore, with !.env.example as an explicit exception.'));
  }
  if (preferences.scanPractices) {
    if (!Object.keys(files).some(p => /(^|\/)README(?:\.md)?$/i.test(p))) result.push(finding('practices', 'low', 'Project runbook is missing', 'README.md', 'No repository README was found.', 'Document configuration, startup, health checks, and deployment rollback.'));
    if (!Object.keys(files).some(p => /(^|\/)(test|tests|__tests__)\/|\.(test|spec)\./.test(p))) result.push(finding('practices', 'low', 'No automated tests detected', 'repository', 'No conventional test files were found in the inspected files.', 'Add tests for critical application behavior and run them in CI.'));
  }
  return result;
}

export function cvssSeverity(vector: string): Severity {
  if (!vector.startsWith('CVSS:3.')) return 'medium';
  const m = Object.fromEntries(vector.split('/').slice(1).map(p => p.split(':')));
  const impactValue: Record<string, number> = { H: .56, L: .22, N: 0 };
  const iss = 1 - (1 - (impactValue[m.C] || 0)) * (1 - (impactValue[m.I] || 0)) * (1 - (impactValue[m.A] || 0));
  const impact = m.S === 'U' ? 6.42 * iss : 7.52 * (iss - .029) - 3.25 * (iss - .02) ** 15;
  const av = ({ N: .85, A: .62, L: .55, P: .2 } as any)[m.AV] || .2;
  const pr = m.PR === 'N' ? .85 : m.PR === 'L' ? (m.S === 'U' ? .62 : .68) : (m.S === 'U' ? .27 : .5);
  const exploit = 8.22 * av * (m.AC === 'L' ? .77 : .44) * pr * (m.UI === 'N' ? .85 : .62);
  const score = impact <= 0 ? 0 : Math.ceil(Math.min((m.S === 'U' ? 1 : 1.08) * (impact + exploit), 10) * 10) / 10;
  return score >= 9 ? 'critical' : score >= 7 ? 'high' : score >= 4 ? 'medium' : 'low';
}
export async function vulnerabilities(dependencies: Dependency[], signal: AbortSignal): Promise<{ findings: Finding[]; warnings: string[] }> {
  const findings: Finding[] = [], warnings: string[] = [];
  const selected = dependencies.slice(0, 500);
  if (dependencies.length > 500) warnings.push('Dependency scan limited to 500 resolved packages.');
  const cache = new Map<string, any>();
  try {
    for (let i = 0; i < selected.length; i += 100) {
      const batch = selected.slice(i, i + 100);
      const response = await requestJson('https://api.osv.dev/v1/querybatch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ queries: batch.map(d => ({ package: { name: d.name, ecosystem: d.ecosystem }, version: d.version })) }) }, signal);
      for (let j = 0; j < batch.length; j++) {
        const dependency = batch[j], entry = response.results[j];
        if (entry?.next_page_token) warnings.push(`Additional OSV results exist for ${dependency.name}; coverage is incomplete.`);
        for (const short of entry?.vulns || []) {
          let v = cache.get(short.id);
          if (!v) { v = await requestJson(`https://api.osv.dev/v1/vulns/${encodeURIComponent(short.id)}`, {}, signal); cache.set(short.id, v); }
          if (v.withdrawn) continue;
          const declared = String(v.database_specific?.severity || '').toLowerCase();
          const severity: Severity = ['critical', 'high', 'medium', 'low'].includes(declared) ? declared as Severity : cvssSeverity(v.severity?.[0]?.score || '');
          const affected = (v.affected || []).filter((a: any) => a.package?.name === dependency.name && a.package?.ecosystem === dependency.ecosystem);
          const fixes = [...new Set<string>(affected.flatMap((a: any) => (a.ranges || []).flatMap((r: any) => r.events.filter((e: any) => e.fixed).map((e: any) => e.fixed))))];
          findings.push({ ...finding('dependencies', severity, v.summary || short.id, dependency.file, (v.details || v.summary || 'Known vulnerability reported by OSV.').slice(0, 6000), fixes.length ? `Upgrade ${dependency.name} to a compatible fixed release (${fixes.join(', ')}). Regenerate your lockfile and run regression tests.` : 'Review the advisory for mitigation. No fixed release is listed; consider removing or replacing this dependency.'), id: `${short.id}:${dependency.name}:${dependency.version}`, package: dependency.name, installed: dependency.version, fixed: fixes.join(', ') || undefined, advisory: `https://osv.dev/vulnerability/${encodeURIComponent(short.id)}` });
        }
      }
    }
  } catch (error) { if (signal.aborted) throw error; warnings.push('OSV lookup was interrupted. Dependency results are incomplete; do not treat this scan as a clean bill of health.'); }
  return { findings, warnings };
}
export function score(findings: Finding[]) {
  const penalty: Record<Severity, number> = { critical: 35, high: 20, medium: 9, low: 3 };
  const categories = Object.fromEntries(Object.keys(weights).map(c => [c, Math.max(0, 100 - findings.filter(f => f.category === c).reduce((s, f) => s + penalty[f.severity], 0))])) as Record<Category, number>;
  const value = Math.round(Object.entries(weights).reduce((s, [c, weight]) => s + categories[c as Category] * weight, 0));
  return { score: value, grade: value >= 90 ? 'A' : value >= 80 ? 'B' : value >= 70 ? 'C' : value >= 60 ? 'D' : 'F', categories };
}
