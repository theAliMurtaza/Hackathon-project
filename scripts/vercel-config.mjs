export function vercelConfig(backendUrl) {
  if (!backendUrl) throw new Error('Set RENDER_BACKEND_URL in Vercel to your HTTPS Render service URL, then redeploy.');
  const url = new URL(backendUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('RENDER_BACKEND_URL must be an HTTPS origin, without a path, credentials, or query.');
  }
  return {
    version: 3,
    routes: [
      { src: '/(.*)', headers: {
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://avatars.githubusercontent.com; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests"
      }, continue: true },
      // External rewrite, not a serverless function. Cookies stay on the frontend domain.
      { src: '/api/(.*)', dest: `${url.origin}/api/$1`, headers: { 'Cache-Control': 'no-store' } },
      { handle: 'filesystem' },
      { src: '/assets/(.*)', status: 404 },
      { src: '/(.*)', dest: '/index.html', headers: { 'Cache-Control': 'no-cache' } }
    ]
  };
}
