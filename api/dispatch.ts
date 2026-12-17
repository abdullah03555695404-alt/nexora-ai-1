import app from '../server/apiApp.ts';

export default function handler(req: any, res: any) {
  const incoming = new URL(req.url || '/', 'http://localhost');
  const routedPath = incoming.searchParams.get('_nexora_path');
  if (!routedPath) {
    res.status(400).json({ error: 'Missing routed API path.' });
    return;
  }

  const segments = routedPath.split('/').filter(Boolean);
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    res.status(400).json({ error: 'Invalid API path.' });
    return;
  }

  incoming.searchParams.delete('_nexora_path');
  const query = incoming.searchParams.toString();
  req.url = '/api/' + segments.join('/') + (query ? '?' + query : '');
  return app(req, res);
}
