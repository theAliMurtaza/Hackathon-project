import type { Repo } from '../shared/types.ts';
export async function requestJson(url: string, init: RequestInit = {}, signal?: AbortSignal): Promise<any> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(url, { ...init, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000) });
    if (response.ok) return response.json();
    if ([429, 502, 503].includes(response.status) && attempt < 2) { await new Promise(r => setTimeout(r, Math.min(Number(response.headers.get('retry-after') || 1), 5) * 1000)); continue; }
    if (response.status === 403 || response.status === 429) throw new Error('Provider access or rate limit reached. Wait a few minutes and try again.');
    if (response.status === 401) throw new Error('GitHub session expired. Sign out and reconnect your account.');
    if (response.status === 404) throw new Error('Repository or branch not found, or access was revoked.');
    throw new Error(`Provider request failed (${response.status}). Please try again.`);
  }
}
export const github = (path: string, token: string, signal?: AbortSignal) => requestJson(`https://api.github.com${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'DeployDock' } }, signal);
export async function repositories(token: string): Promise<Repo[]> {
  const result: Repo[] = [];
  for (let page = 1; page <= 20; page++) {
    const batch = await github(`/user/repos?per_page=100&sort=pushed&page=${page}`, token);
    result.push(...batch.map((r: any) => ({ id: r.id, name: r.name, full_name: r.full_name, description: r.description || '', language: r.language || 'Other', private: r.private, stargazers_count: r.stargazers_count, pushed_at: r.pushed_at, default_branch: r.default_branch })));
    if (batch.length < 100) break;
  }
  return result;
}
const textFile = /(?:\.(?:[cm]?[jt]sx?|py|go|rb|rs|java|php|env|ya?ml|json|toml|ini|cfg|conf|sh|txt|md|lock|properties)|(?:^|\/)(?:Dockerfile|\.gitignore|\.env[^/]*|Gemfile|go\.mod))$/i;
export async function fetchRepository(repo: string, branch: string, token: string, signal: AbortSignal, progress: (message: string) => void) {
  const commit = await github(`/repos/${repo}/commits/${encodeURIComponent(branch)}`, token, signal);
  const tree = await github(`/repos/${repo}/git/trees/${commit.commit.tree.sha}?recursive=1`, token, signal);
  const candidates = tree.tree.filter((f: any) => f.type === 'blob' && textFile.test(f.path) && !/(^|\/)(node_modules|vendor|dist|build|\.git|\.venv)\//.test(f.path));
  const priority = (p: string) => /(^|\/)(package(-lock)?\.json|requirements[^/]*\.txt|pyproject\.toml|poetry\.lock|go\.mod|Dockerfile|\.env[^/]*|\.gitignore)$/.test(p) ? 0 : 1;
  candidates.sort((a: any, b: any) => priority(a.path) - priority(b.path) || a.path.length - b.path.length);
  const warnings: string[] = [];
  if (tree.truncated) warnings.push('GitHub truncated the file tree; coverage is incomplete.');
  const selected = candidates.filter((f: any) => f.size <= 2_000_000).slice(0, 300);
  if (selected.length < candidates.length) warnings.push(`Inspected ${selected.length} of ${candidates.length} candidate files (300-file / 2 MB-per-file limits).`);
  const files: Record<string, string> = {};
  let index = 0, bytes = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (index < selected.length) {
      signal.throwIfAborted();
      const f = selected[index++];
      if (bytes + f.size > 20_000_000) { if (!warnings.some(w => w.startsWith('20 MB'))) warnings.push('20 MB scan budget reached; some files were skipped.'); continue; }
      bytes += f.size;
      try { const blob = await github(`/repos/${repo}/git/blobs/${f.sha}`, token, signal); files[f.path] = Buffer.from(blob.content, 'base64').toString('utf8'); }
      catch (error) { if (signal.aborted) throw error; warnings.push(`Could not inspect ${f.path}.`); }
      if (Object.keys(files).length % 30 === 0) progress(`Fetched ${Object.keys(files).length} repository files into memory.`);
    }
  }));
  if (!Object.keys(files).length) throw new Error('No supported text files could be read in this repository.');
  return { files, commit: commit.sha, warnings };
}
