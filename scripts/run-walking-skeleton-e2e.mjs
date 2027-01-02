import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, openSync, readFileSync, rmSync, closeSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dbRequire = createRequire(new URL('../db/package.json', import.meta.url));
const postgres = dbRequire('postgres');

const STOREFRONT_PORT = 3000;
const DASHBOARD_PORT = 3001;
const STOREFRONT_URL = `http://127.0.0.1:${STOREFRONT_PORT}`;
const DASHBOARD_URL = `http://127.0.0.1:${DASHBOARD_PORT}`;

const stagingAuth = process.argv.includes('--staging-auth') || process.env.APP_ENV === 'staging';

function loadRootDatabaseUrl() {
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL;
  }
  const envPath = resolve(repoRoot, '.env');
  if (existsSync(envPath)) {
    const content = readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || !line.startsWith('DATABASE_URL=')) continue;
      const value = line.slice('DATABASE_URL='.length).trim();
      return value.replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  throw new Error('DATABASE_URL is not set in environment or root .env.');
}

function normalizeServerUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.hostname === 'localhost') {
    parsed.hostname = '127.0.0.1';
  }
  return parsed;
}

function withDatabase(baseUrl, dbName) {
  const next = new URL(baseUrl.toString());
  next.pathname = `/${dbName}`;
  return next.toString();
}

function runCommand(command, args, env) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: repoRoot,
      env,
      stdio: 'inherit',
    });
    child.on('error', rejectPromise);
    child.on('exit', (code, signal) => {
      if (code === 0) {
        resolvePromise();
      } else {
        rejectPromise(
          new Error(`Command failed (${signal ?? code}): ${command} ${args.join(' ')}`),
        );
      }
    });
  });
}

function startBackground(command, args, env, logFd) {
  const child = spawn(command, args, {
    cwd: repoRoot,
    env,
    detached: process.platform !== 'win32',
    stdio: logFd !== undefined ? ['ignore', logFd, logFd] : 'inherit',
  });
  return child;
}

function signalProcessGroup(child, signal) {
  if (!child || child.pid === undefined || child.exitCode !== null) return;
  try {
    if (process.platform !== 'win32') {
      process.kill(-child.pid, signal);
    } else {
      child.kill(signal);
    }
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ESRCH') {
      return;
    }
  }
}

async function stopChild(child) {
  if (!child || child.pid === undefined || child.exitCode !== null) return;
  const exited = new Promise((resolvePromise) => {
    child.once('exit', () => resolvePromise());
  });
  signalProcessGroup(child, 'SIGINT');
  const afterSigint = await Promise.race([
    exited.then(() => true),
    new Promise((resolvePromise) => setTimeout(() => resolvePromise(false), 3_000)),
  ]);
  if (afterSigint) return;

  signalProcessGroup(child, 'SIGTERM');
  const afterSigterm = await Promise.race([
    exited.then(() => true),
    new Promise((resolvePromise) => setTimeout(() => resolvePromise(false), 3_000)),
  ]);
  if (afterSigterm) return;

  signalProcessGroup(child, 'SIGKILL');
  await Promise.race([exited, new Promise((resolvePromise) => setTimeout(resolvePromise, 2_000))]);
}

async function waitForHealth(url, label, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no response';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        const body = await response.json();
        if (body?.status === 'ok') {
          console.log(`Ready: ${label} (${url})`);
          return;
        }
        lastError = `unexpected body ${JSON.stringify(body)}`;
      } else {
        lastError = `HTTP ${response.status}`;
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
  }
  throw new Error(`Timed out waiting for ${label} at ${url}: ${lastError}`);
}

async function waitForWorkerReady(logPath, child, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      const logTail = existsSync(logPath) ? readFileSync(logPath, 'utf8') : '';
      throw new Error(`Worker exited early with code ${child.exitCode}.\n${logTail}`);
    }
    if (existsSync(logPath)) {
      const content = readFileSync(logPath, 'utf8');
      if (content.includes('"event":"worker.ready"')) {
        console.log('Ready: worker');
        return;
      }
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));
  }
  const logTail = existsSync(logPath) ? readFileSync(logPath, 'utf8') : '';
  throw new Error(`Timed out waiting for worker readiness log line.\n${logTail}`);
}

async function main() {
  for (const app of ['storefront', 'dashboard']) {
    const serverEntry = resolve(
      repoRoot,
      'frontend',
      app,
      '.next',
      'standalone',
      'frontend',
      app,
      'server.js',
    );
    if (!existsSync(serverEntry)) {
      throw new Error(
        `Missing standalone build for ${app} (${serverEntry}). Build storefront and dashboard first.`,
      );
    }
  }

  const baseUrl = normalizeServerUrl(loadRootDatabaseUrl());
  const adminDbUrl = withDatabase(baseUrl, 'postgres');
  const tempDbName = `findeg_pw_${Date.now()}_${randomBytes(4).toString('hex')}`;
  const tempDbUrl = withDatabase(baseUrl, tempDbName);

  const appEnv = stagingAuth ? 'staging' : 'local';
  const basicAuthPassword = stagingAuth
    ? process.env.STAGING_BASIC_AUTH_PASSWORD || `pw-basic-${randomBytes(8).toString('hex')}`
    : undefined;
  const staffPassword = stagingAuth
    ? process.env.STAGING_SEED_STAFF_PASSWORD || `pw-staff-${randomBytes(8).toString('hex')}`
    : process.env.STAGING_SEED_STAFF_PASSWORD || 'password123';
  const quoteSecret =
    process.env.CHECKOUT_QUOTE_SECRET || 'local-playwright-checkout-quote-secret-32chars';
  const revalidateSecret =
    process.env.REVALIDATE_SECRET || 'local-playwright-revalidate-secret-32chars';
  const controlToken = randomBytes(16).toString('hex');

  const tempDir = mkdtempSync(join(tmpdir(), 'findeg-pw-'));
  const workerLogPath = join(tempDir, 'worker.log');
  let workerLogFd;

  const admin = postgres(adminDbUrl, { max: 1, onnotice: () => {} });
  const children = [];
  let storefrontChild;
  let controlServer;

  try {
    console.log(`Creating ephemeral Postgres database: ${tempDbName} (mode=${appEnv})`);
    await admin`create database ${admin(tempDbName)}`;

    const baseServiceEnv = {
      ...process.env,
      APP_ENV: appEnv,
      NODE_ENV: 'production',
      DATABASE_URL: tempDbUrl,
      DB_SSL: 'false',
      MAIL_ADAPTER: 'log',
      CHECKOUT_QUOTE_SECRET: quoteSecret,
      REVALIDATE_SECRET: revalidateSecret,
      STOREFRONT_INTERNAL_URL: STOREFRONT_URL,
      NEXT_PUBLIC_SITE_URL: STOREFRONT_URL,
      HOSTNAME: '127.0.0.1',
      WORKER_POLL_INTERVAL_MS: '250',
      ...(stagingAuth
        ? {
            STAGING_BASIC_AUTH_PASSWORD: basicAuthPassword,
            STAGING_SEED_STAFF_PASSWORD: staffPassword,
          }
        : {}),
    };

    const startStorefront = () => {
      const child = startBackground(
        process.execPath,
        [
          resolve(repoRoot, 'scripts/architecture/start-next-standalone.mjs'),
          'storefront',
          String(STOREFRONT_PORT),
        ],
        { ...baseServiceEnv, NEXT_PUBLIC_APP_URL: STOREFRONT_URL },
      );
      storefrontChild = child;
      children.push(child);
      return child;
    };

    console.log(`Resetting synthetic database ${tempDbName}...`);
    await runCommand('pnpm', ['--filter', '@findeg/db', 'db:reset-synthetic'], baseServiceEnv);

    startStorefront();

    const dashboardChild = startBackground(
      process.execPath,
      [
        resolve(repoRoot, 'scripts/architecture/start-next-standalone.mjs'),
        'dashboard',
        String(DASHBOARD_PORT),
      ],
      { ...baseServiceEnv, NEXT_PUBLIC_APP_URL: DASHBOARD_URL },
    );
    children.push(dashboardChild);

    workerLogFd = openSync(workerLogPath, 'a');
    const workerChild = startBackground('pnpm', ['worker:start'], baseServiceEnv, workerLogFd);
    children.push(workerChild);

    await Promise.all([
      waitForHealth(`${STOREFRONT_URL}/api/health`, 'storefront'),
      waitForHealth(`${DASHBOARD_URL}/api/health`, 'dashboard'),
      waitForWorkerReady(workerLogPath, workerChild),
    ]);

    controlServer = createServer(async (req, res) => {
      if (req.method === 'POST' && req.url === '/restart-storefront') {
        if (req.headers['x-control-token'] !== controlToken) {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'Unauthorized' }));
          return;
        }
        try {
          console.log('Restarting standalone storefront for freshness verification...');
          await stopChild(storefrontChild);
          startStorefront();
          await waitForHealth(`${STOREFRONT_URL}/api/health`, 'storefront (restarted)');
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ restarted: true }));
        } catch (error) {
          console.error('Failed to restart standalone storefront:', error);
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'Failed to restart storefront' }));
        }
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((resolvePromise) => controlServer.listen(0, '127.0.0.1', resolvePromise));
    const controlAddr = controlServer.address();
    const controlUrl = `http://127.0.0.1:${controlAddr.port}/restart-storefront`;

    const playwrightEnv = {
      ...process.env,
      APP_ENV: appEnv,
      STAGING_STOREFRONT_URL: STOREFRONT_URL,
      STAGING_DASHBOARD_URL: DASHBOARD_URL,
      STAGING_READONLY_DATABASE_URL: tempDbUrl,
      WORKER_LOG_PATH: workerLogPath,
      STAGING_SEED_STAFF_PASSWORD: staffPassword,
      STOREFRONT_RESTART_URL: controlUrl,
      STOREFRONT_RESTART_TOKEN: controlToken,
      ...(stagingAuth
        ? {
            STAGING_BASIC_AUTH_PASSWORD: basicAuthPassword,
          }
        : {
            STAGING_BASIC_AUTH_PASSWORD: '',
          }),
    };

    console.log(`Running Playwright suite (APP_ENV=${appEnv})...`);
    await runCommand(
      'pnpm',
      ['exec', 'playwright', 'test', '--config', 'playwright.staging.config.ts'],
      playwrightEnv,
    );
  } finally {
    if (controlServer) {
      await new Promise((resolvePromise) => controlServer.close(() => resolvePromise()));
    }
    await Promise.all(children.map((child) => stopChild(child)));
    if (workerLogFd !== undefined) {
      closeSync(workerLogFd);
    }
    rmSync(tempDir, { recursive: true, force: true });
    try {
      await admin`drop database if exists ${admin(tempDbName)} with (force)`;
      console.log(`Dropped ephemeral Postgres database: ${tempDbName}`);
    } finally {
      await admin.end({ timeout: 5 });
    }
  }
}

await main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
