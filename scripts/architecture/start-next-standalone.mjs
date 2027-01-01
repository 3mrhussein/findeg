import { spawn } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ALLOWED_APPS = new Set(['storefront', 'dashboard']);

const [, , app, rawPort] = process.argv;

if (!app || !ALLOWED_APPS.has(app)) {
  console.error(
    `Usage: node scripts/architecture/start-next-standalone.mjs <storefront|dashboard> <port>`,
  );
  process.exit(1);
}

const port = Number(rawPort);
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error(`Invalid port "${rawPort ?? ''}" — expected an integer between 1 and 65535.`);
  process.exit(1);
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const appDir = resolve(repoRoot, 'frontend', app);
const standaloneRoot = resolve(appDir, '.next', 'standalone');
const standaloneAppDir = resolve(standaloneRoot, 'frontend', app);
const serverEntry = resolve(standaloneAppDir, 'server.js');

if (!existsSync(serverEntry)) {
  console.error(`Standalone server entry not found at ${serverEntry}. Run the ${app} build first.`);
  process.exit(1);
}

const staticSrc = resolve(appDir, '.next', 'static');
const staticDest = resolve(standaloneAppDir, '.next', 'static');
if (!existsSync(staticSrc)) {
  console.error(`Static assets directory not found at ${staticSrc}. Run the ${app} build first.`);
  process.exit(1);
}
rmSync(staticDest, { recursive: true, force: true });
cpSync(staticSrc, staticDest, { recursive: true });

const publicSrc = resolve(appDir, 'public');
const publicDest = resolve(standaloneAppDir, 'public');
if (existsSync(publicSrc)) {
  rmSync(publicDest, { recursive: true, force: true });
  cpSync(publicSrc, publicDest, { recursive: true });
}

const child = spawn(process.execPath, [serverEntry], {
  cwd: standaloneRoot,
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT: String(port),
    HOSTNAME: process.env.HOSTNAME || '0.0.0.0',
  },
});

const forwardSignal = (signal) => {
  if (!child.killed) {
    child.kill(signal);
  }
};

process.on('SIGINT', () => forwardSignal('SIGINT'));
process.on('SIGTERM', () => forwardSignal('SIGTERM'));

child.on('error', (error) => {
  console.error(`Failed to start ${app} standalone server:`, error);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
