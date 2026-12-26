import { spawn } from 'node:child_process';
import { createServer } from 'vite';

const API_PORT = process.env.API_PORT || '8787';
const WEB_PORT = Number(process.env.PORT) || 5173;

const api = spawn(process.execPath, ['server.mjs', '--api-only'], {
  stdio: 'inherit',
  env: { ...process.env, PORT: API_PORT },
});

let shuttingDown = false;
let vite;

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (api && !api.killed) api.kill();
  try {
    await vite?.close();
  } catch {
    /* ignore */
  }
  process.exit(code);
}

api.on('exit', (code) => {
  if (!shuttingDown) {
    console.error(`[dev] API server stopped unexpectedly (code ${code}).`);
    shutdown(code || 1);
  }
});

api.on('error', (error) => {
  console.error('[dev] Could not start the API server:', error.message);
  shutdown(1);
});

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

vite = await createServer({
  server: {
    port: WEB_PORT,
    open: process.argv.includes('--open'),
  },
});

await vite.listen();
vite.printUrls();
