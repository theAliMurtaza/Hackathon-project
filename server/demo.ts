import type { Repo } from '../shared/types.ts';
const descriptions = [
  ['ecommerce-platform', 'Full-stack storefront with Stripe checkout, inventory, and order management.', 'TypeScript', 128],
  ['careloop-api', 'Appointment scheduling and patient workflows, powered by FastAPI.', 'Python', 46],
  ['ai-interview-coach', 'Real-time interview practice with conversational AI and personalized feedback.', 'Python', 89],
  ['customer-support-agent', 'A helpful support agent with retrieval and knowledge base search.', 'TypeScript', 34],
  ['code-analysis-engine', 'Static code analysis and dependency insights for engineering teams.', 'Go', 216],
  ['portfolio-nextjs', 'A thoughtfully crafted portfolio built with Next.js and TypeScript.', 'TypeScript', 12]
];
export const demoRepos: Repo[] = descriptions.map((d, i) => ({ id: i + 1, name: String(d[0]), full_name: `demo-workspace/${d[0]}`, description: String(d[1]), language: String(d[2]), private: i < 4, stargazers_count: Number(d[3]), pushed_at: new Date(Date.now() - (i + 1) * 3600000).toISOString(), default_branch: 'main' }));
export function demoFiles(repo: string): Record<string, string> {
  const python = /careloop|interview/.test(repo), go = repo.includes('analysis-engine');
  const files: Record<string, string> = {
    'README.md': '# Example application\nThis is an intentionally insecure demo fixture.',
    '.gitignore': 'node_modules\n.venv\n',
    'Dockerfile': `FROM ${python ? 'python:latest' : 'node:latest'}\nWORKDIR /app\nCOPY . .\nCMD ["${python ? 'python' : 'node'}", "${python ? 'main.py' : 'src/index.js'}"]`,
    '.env.example': 'SESSION_SECRET=change_me_before_deploy\n',
  };
  if (python) { files['requirements.txt'] = 'fastapi==0.110.0\nuvicorn==0.27.1\npydantic==2.6.4\npsycopg2==2.9.9\nredis==5.0.1'; files['main.py'] = 'from fastapi import FastAPI\napp = FastAPI()\nDEBUG = True\n@app.get("/")\ndef index():\n    return {"status": "ok"}'; }
  else if (go) { files['go.mod'] = 'module example.com/engine\ngo 1.25\nrequire golang.org/x/net v0.17.0'; files['main.go'] = 'package main\nfunc main() {}'; }
  else { files['package.json'] = JSON.stringify({ name: 'example', type: 'module', scripts: { start: 'node src/index.js' }, dependencies: { express: '4.17.1', jsonwebtoken: '8.5.1', pg: '8.11.3' }, devDependencies: { typescript: '5.9.3' } }); files['src/index.js'] = 'import express from "express";\nconst app = express();\napp.get("/", (req,res) => res.json({status:"ok"}));\napp.listen(3000, "0.0.0.0");'; }
  // An inert, assembled test credential exercises redaction without containing a real secret.
  if (repo.includes('support')) files['src/config.ts'] = 'export const api_key = "' + 'demoOnlyInertCredentialForTesting123456' + '";';
  return files;
}
