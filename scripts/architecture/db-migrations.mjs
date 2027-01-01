import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultDbDir = fileURLToPath(new URL('../../db', import.meta.url));
const drizzleKitBin = join(defaultDbDir, 'node_modules/drizzle-kit/bin.cjs');

/**
 * Collects a sorted map of relative path -> UTF-8 content for all files under `rootDir`.
 */
function snapshotDirectory(rootDir, currentDir = rootDir, map = new Map()) {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      snapshotDirectory(rootDir, fullPath, map);
    } else if (entry.isFile()) {
      map.set(relative(rootDir, fullPath), readFileSync(fullPath, 'utf8'));
    }
  }
  return map;
}

function diffSnapshots(before, after) {
  const changes = [];
  for (const [file, content] of after.entries()) {
    if (!before.has(file)) {
      changes.push(`added ${file}`);
    } else if (before.get(file) !== content) {
      changes.push(`modified ${file}`);
    }
  }
  for (const file of before.keys()) {
    if (!after.has(file)) {
      changes.push(`removed ${file}`);
    }
  }
  return changes.sort();
}

/**
 * Stages an isolated copy of `drizzle.config.ts`, `src/schema/`, and `migrations/`
 * so drift checks and negative tests never mutate the repository's `db/migrations/`.
 */
export function stageTempDbWorkspace({
  dbDir = defaultDbDir,
  schemaDir = join(dbDir, 'src/schema'),
  migrationsDir = join(dbDir, 'migrations'),
  configPath = join(dbDir, 'drizzle.config.ts'),
} = {}) {
  const tmpDir = mkdtempSync(join(tmpdir(), 'findeg-migration-gate-'));
  try {
    symlinkSync(join(dbDir, 'node_modules'), join(tmpDir, 'node_modules'));
    cpSync(configPath, join(tmpDir, 'drizzle.config.ts'));
    cpSync(schemaDir, join(tmpDir, 'src/schema'), { recursive: true });
    symlinkSync(join(dbDir, 'src/types'), join(tmpDir, 'src/types'));
    cpSync(migrationsDir, join(tmpDir, 'migrations'), { recursive: true });
  } catch (error) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw error;
  }

  return {
    tmpDir,
    configCopy: join(tmpDir, 'drizzle.config.ts'),
    schemaCopy: join(tmpDir, 'src/schema'),
    migrationsCopy: join(tmpDir, 'migrations'),
    cleanup() {
      rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

/**
 * Executes `drizzle-kit` with an explicit `DATABASE_URL` so checks work even
 * when no repo-root `.env` file exists (e.g., CI `architecture` job).
 */
export function runDrizzleKit(args, { cwd = defaultDbDir, databaseUrl }) {
  const result = spawnSync(process.execPath, [drizzleKitBin, ...args], {
    cwd,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    timeout: 60_000,
  });

  return {
    status: result.status,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
  };
}

/**
 * Validates that every entry in `meta/_journal.json` has sequential indices and
 * matching `<tag>.sql` and `meta/<idx>_snapshot.json` files (which `drizzle-kit check`
 * alone does not always catch when a journal entry points to a missing file).
 */
function verifyJournalIntegrity(migrationsDir) {
  const journalPath = join(migrationsDir, 'meta/_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
  if (!Array.isArray(journal.entries) || journal.entries.length === 0) {
    throw new Error(`Invalid migration journal ${journalPath}: expected non-empty entries array.`);
  }
  for (const [position, entry] of journal.entries.entries()) {
    if (entry.idx !== position) {
      throw new Error(
        `Invalid migration journal ${journalPath}: expected idx ${String(position)} at position ${String(position)}, got ${String(entry.idx)}.`,
      );
    }
    const sqlPath = join(migrationsDir, `${entry.tag}.sql`);
    if (!existsSync(sqlPath)) {
      throw new Error(`Missing migration SQL file referenced by journal: ${entry.tag}.sql`);
    }
    const prefix = String(entry.idx).padStart(4, '0');
    const snapshotPath = join(migrationsDir, 'meta', `${prefix}_snapshot.json`);
    if (!existsSync(snapshotPath)) {
      throw new Error(
        `Missing migration snapshot file referenced by journal: meta/${prefix}_snapshot.json`,
      );
    }
  }
}

/**
 * Runs `drizzle-kit check` and journal file validation, throwing on any failure.
 */
export function verifyDrizzleCheck({
  cwd = defaultDbDir,
  configPath = './drizzle.config.ts',
  migrationsDir = join(cwd, 'migrations'),
  databaseUrl,
} = {}) {
  const result = runDrizzleKit(['check', '--config', configPath], { cwd, databaseUrl });
  if (result.status !== 0) {
    throw new Error(`drizzle-kit check failed (exit ${String(result.status)}):\n${result.output}`);
  }
  verifyJournalIntegrity(migrationsDir);
  return result;
}

/**
 * Copies the schema, config, and migrations to a temp directory, runs
 * `drizzle-kit generate`, and asserts zero migration files or journal/snapshot
 * changes were produced and that drizzle-kit reported no schema changes.
 */
export function verifyZeroMigrationDrift({
  dbDir = defaultDbDir,
  schemaDir = join(dbDir, 'src/schema'),
  migrationsDir = join(dbDir, 'migrations'),
  configPath = join(dbDir, 'drizzle.config.ts'),
  databaseUrl,
  mutateStagedWorkspace,
} = {}) {
  const staged = stageTempDbWorkspace({
    dbDir: resolve(dbDir),
    schemaDir: resolve(schemaDir),
    migrationsDir: resolve(migrationsDir),
    configPath: resolve(configPath),
  });

  try {
    if (mutateStagedWorkspace) mutateStagedWorkspace(staged);

    const before = snapshotDirectory(staged.migrationsCopy);
    const result = runDrizzleKit(['generate', '--config', './drizzle.config.ts'], {
      cwd: staged.tmpDir,
      databaseUrl,
    });
    const after = snapshotDirectory(staged.migrationsCopy);
    const changes = diffSnapshots(before, after);

    if (result.status !== 0) {
      throw new Error(
        `drizzle-kit generate failed (exit ${String(result.status)}):\n${result.output}`,
      );
    }

    if (changes.length > 0 || !/no schema changes/i.test(result.output)) {
      throw new Error(
        `Schema drift detected between TypeScript schema and db/migrations/:\n` +
          `  changes: ${changes.length > 0 ? changes.join(', ') : '(none written, unexpected output)'}\n` +
          `  output:\n${result.output}`,
      );
    }

    return result;
  } finally {
    staged.cleanup();
  }
}
