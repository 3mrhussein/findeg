#!/usr/bin/env node
// Checked publisher for tracker issue bodies (R04, issue #492).
//
// Each plan entry carries the approved preimage (the body the publisher expects
// to find) and the next body. For every target the publisher:
//   1. skips targets a durable journal already verified for the same next body;
//   2. re-reads the live body immediately before writing (narrows, but does not
//      remove, the read/write race: GitHub offers no verified compare-and-swap);
//   3. no-ops when the live body already equals the next body;
//   4. halts with a drift error when the live body matches neither preimage nor next;
//   5. journals write intent, writes, re-reads and verifies read-back, then journals the outcome.
// See docs/agents/tracker-publication.md for the investigation and limits.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
  writeSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const EVENTS = Object.freeze({
  NOOP: 'noop',
  INTENT: 'intent',
  WRITTEN: 'written',
  VERIFIED: 'verified',
  DRIFT: 'drift',
  WRITE_FAILED: 'write-failed',
  VERIFY_FAILED: 'verify-failed',
});

const REPO_PATTERN = /^[^/\s]+\/[^/\s]+$/;

export class PublicationError extends Error {
  constructor(message, results) {
    super(message);
    this.name = 'PublicationError';
    this.results = results;
  }
}

export function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function targetKey({ repo, number }) {
  return `${repo}#${number}`;
}

export function validatePlan(plan) {
  if (!Array.isArray(plan)) throw new TypeError('plan must be an array');
  const seen = new Set();
  return plan.map((entry, index) => {
    const { repo, number, preimage, body } = entry ?? {};
    if (typeof repo !== 'string' || !REPO_PATTERN.test(repo)) {
      throw new TypeError(`plan[${index}].repo must be "owner/name"`);
    }
    if (!Number.isInteger(number) || number < 1) {
      throw new TypeError(`plan[${index}].number must be a positive integer`);
    }
    if (typeof preimage !== 'string' || typeof body !== 'string') {
      throw new TypeError(`plan[${index}] needs string "preimage" and "body"`);
    }
    const key = targetKey({ repo, number });
    if (seen.has(key)) throw new TypeError(`plan lists ${key} more than once`);
    seen.add(key);
    return { key, repo, number, preimage, body };
  });
}

// Journal: append-only JSON lines, fsynced per event. A torn final line (crash
// mid-append) is ignored; the live read in publish() is authoritative anyway.
export function readJournal(path) {
  if (!path || !existsSync(path)) return [];
  const events = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      // Torn or corrupt line: ignore it rather than trusting partial data.
    }
  }
  return events;
}

export function appendJournal(path, event) {
  const fd = openSync(path, 'a');
  try {
    writeSync(fd, `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

// A target is done for resume purposes when the journal verified (or found
// already-equal) the same next body. Skipping never writes, so it is safe even
// if the live body has since changed.
export function completedKeys(events) {
  const done = new Map();
  for (const event of events) {
    if (event.event === EVENTS.VERIFIED || event.event === EVENTS.NOOP) {
      done.set(event.target, event.nextSha);
    }
  }
  return done;
}

export async function publish({ plan, client, journalPath, dryRun = false }) {
  const entries = validatePlan(plan);
  const done = dryRun ? new Map() : completedKeys(readJournal(journalPath));
  const results = [];

  // Journal every event; results hold one final outcome per target.
  const journal = (entry, event, extra = {}) => {
    if (dryRun) return;
    appendJournal(journalPath, {
      target: entry.key,
      event,
      preimageSha: sha256(entry.preimage),
      nextSha: sha256(entry.body),
      ...extra,
    });
  };
  const finish = (entry, outcome, extra = {}) => {
    results.push({ key: entry.key, outcome, ...extra });
  };

  for (const entry of entries) {
    const target = { repo: entry.repo, number: entry.number };

    if (done.get(entry.key) === sha256(entry.body)) {
      results.push({ key: entry.key, outcome: 'resumed-skip' });
      continue;
    }

    // Immediate re-read: the decision below is made on the body just before writing.
    const live = await client.read(target);
    if (live === entry.body) {
      journal(entry, EVENTS.NOOP);
      finish(entry, EVENTS.NOOP);
      continue;
    }
    if (live !== entry.preimage) {
      journal(entry, EVENTS.DRIFT);
      finish(entry, EVENTS.DRIFT);
      throw new PublicationError(
        `${entry.key} changed since the plan was approved; refusing to overwrite (run halted)`,
        results,
      );
    }
    if (dryRun) {
      finish(entry, 'would-write');
      continue;
    }

    journal(entry, EVENTS.INTENT);
    try {
      await client.write(target, entry.body);
    } catch (error) {
      journal(entry, EVENTS.WRITE_FAILED, { message: String(error?.message ?? error) });
      finish(entry, EVENTS.WRITE_FAILED);
      throw new PublicationError(`${entry.key} write failed (run halted)`, results);
    }
    journal(entry, EVENTS.WRITTEN);

    const readBack = await client.read(target);
    if (readBack !== entry.body) {
      journal(entry, EVENTS.VERIFY_FAILED);
      finish(entry, EVENTS.VERIFY_FAILED);
      throw new PublicationError(
        `${entry.key} read-back does not match the written body (run halted)`,
        results,
      );
    }
    journal(entry, EVENTS.VERIFIED);
    finish(entry, EVENTS.VERIFIED);
  }

  return results;
}

// Real GitHub client via the gh CLI. `exec` is injectable for tests.
export function ghClient({ exec = execFileSync } = {}) {
  return {
    async read({ repo, number }) {
      const out = exec('gh', ['issue', 'view', String(number), '--repo', repo, '--json', 'body'], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      });
      return JSON.parse(out).body ?? '';
    },
    async write({ repo, number }, body) {
      const dir = mkdtempSync(join(tmpdir(), 'tracker-publish-'));
      const file = join(dir, 'body.md');
      try {
        writeFileSync(file, body, 'utf8');
        exec('gh', ['issue', 'edit', String(number), '--repo', repo, '--body-file', file], {
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

function parseArgs(argv) {
  const args = { planPath: null, journalPath: null, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--journal') args.journalPath = argv[++i];
    else if (arg === '--dry-run') args.dryRun = true;
    else if (!args.planPath) args.planPath = arg;
    else throw new Error(`unexpected argument: ${arg}`);
  }
  if (!args.planPath || !args.journalPath) {
    throw new Error('usage: tracker-publish.mjs <plan.json> --journal <journal.jsonl> [--dry-run]');
  }
  return args;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const plan = JSON.parse(readFileSync(args.planPath, 'utf8'));
    const results = await publish({
      plan,
      client: ghClient(),
      journalPath: args.journalPath,
      dryRun: args.dryRun,
    });
    process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    if (error instanceof PublicationError) {
      process.stderr.write(`${JSON.stringify(error.results, null, 2)}\n`);
    }
    process.exitCode = 1;
  }
}
