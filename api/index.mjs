import { createMidnightServer } from '../server.mjs';

// Vercel serverless entry point. vercel.json rewrites every /api/* request
// to this function with the original sub-path preserved in ?path=..., which
// we restore before delegating to the shared Midnight Lane handler.
let cachedHandler = null;

export const config = {
  api: {
    // The shared handler reads the raw request stream itself.
    bodyParser: false,
  },
};

export default function handler(req, res) {
  if (!cachedHandler) {
    cachedHandler = createMidnightServer().requestHandler;
  }

  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const rewrittenPath = url.searchParams.get('path');
    if (rewrittenPath !== null) {
      url.pathname = `/api/${rewrittenPath}`;
      url.searchParams.delete('path');
      req.url = `${url.pathname}${url.search}`;
    }
  } catch {
    /* keep the original URL */
  }

  return cachedHandler(req, res);
}
