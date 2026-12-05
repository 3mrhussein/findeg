// Run with: node --test scripts/tracker-publish.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  EVENTS,
  PublicationError,
  appendJournal,
  ghClient,
  publish,
  readJournal,
  sha256,
} from './tracker-publish.mjs';

// Deterministic fake remote: bodies keyed by "repo#number". Hooks simulate races and failures.
function fakeRemote(initial, hooks = {}) {
  const bodies = new Map(Object.entries(initial));
  const writes = [];
  const key = ({ repo, number }) => `${repo}#${number}`;
  return {
    bodies,
    writes,
    client: {
      async read(target) {
        const k = key(target);
        hooks.onRead?.(k, bodies);
        if (!bodies.has(k)) throw new Error(`missing ${k}`);
        return bodies.get(k);
      },
      async write(target, body) {
        const k = key(target);
        hooks.onWrite?.(k, bodies);
        if (hooks.failWriteFor === k) throw new Error('simulated gateway timeout');
        writes.push(k);
        bodies.set(k, hooks.corruptWriteFor === k ? `${body} (mangled)` : body);
      },
    },
  };
}

function tempJournal() {
  const dir = mkdtempSync(join(tmpdir(), 'tracker-journal-'));
  return {
    path: join(dir, 'journal.jsonl'),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

const repo = 'acme/widgets';
const entry = (number, preimage, body) => ({ repo, number, preimage, body });

test('writes changed bodies, verifies read-back, and journals each outcome', async () => {
  const remote = fakeRemote({ [`${repo}#1`]: 'old one', [`${repo}#2`]: 'old two' });
  const journal = tempJournal();
  try {
    const results = await publish({
      plan: [entry(1, 'old one', 'new one'), entry(2, 'old two', 'new two')],
      client: remote.client,
      journalPath: journal.path,
    });
    assert.deepEqual(remote.writes, [`${repo}#1`, `${repo}#2`]);
    assert.equal(remote.bodies.get(`${repo}#1`), 'new one');
    assert.equal(remote.bodies.get(`${repo}#2`), 'new two');
    assert.deepEqual(
      results.map((r) => r.outcome),
      [EVENTS.VERIFIED, EVENTS.VERIFIED],
    );
    const events = readJournal(journal.path).map((e) => e.event);
    assert.deepEqual(events, [
      EVENTS.INTENT,
      EVENTS.WRITTEN,
      EVENTS.VERIFIED,
      EVENTS.INTENT,
      EVENTS.WRITTEN,
      EVENTS.VERIFIED,
    ]);
  } finally {
    journal.cleanup();
  }
});

test('skips writes when the live body already equals the next body', async () => {
  const remote = fakeRemote({ [`${repo}#1`]: 'already done' });
  const journal = tempJournal();
  try {
    const results = await publish({
      plan: [entry(1, 'old', 'already done')],
      client: remote.client,
      journalPath: journal.path,
    });
    assert.deepEqual(remote.writes, []);
    assert.equal(results[0].outcome, EVENTS.NOOP);
    assert.deepEqual(
      readJournal(journal.path).map((e) => e.event),
      [EVENTS.NOOP],
    );
  } finally {
    journal.cleanup();
  }
});

test('rejects a changed remote body and never overwrites it', async () => {
  const remote = fakeRemote({
    [`${repo}#1`]: 'someone else edited this',
    [`${repo}#2`]: 'old two',
  });
  const journal = tempJournal();
  try {
    await assert.rejects(
      publish({
        plan: [entry(1, 'approved preimage', 'new one'), entry(2, 'old two', 'new two')],
        client: remote.client,
        journalPath: journal.path,
      }),
      (error) => {
        assert.ok(error instanceof PublicationError);
        assert.match(error.message, /changed since the plan was approved/);
        assert.equal(error.results[0].outcome, EVENTS.DRIFT);
        return true;
      },
    );
    assert.deepEqual(remote.writes, []);
    assert.equal(remote.bodies.get(`${repo}#1`), 'someone else edited this');
    assert.equal(remote.bodies.get(`${repo}#2`), 'old two', 'run halts before later targets');
  } finally {
    journal.cleanup();
  }
});

test('a concurrent edit during the write window is caught by read-back, not reported as success', async () => {
  // Read #1 (pre-write check) sees the preimage; the concurrent edit lands before read #2 (read-back).
  let reads = 0;
  const remote = fakeRemote(
    { [`${repo}#1`]: 'old' },
    {
      onRead: (k, bodies) => {
        reads += 1;
        if (reads === 2) bodies.set(k, 'concurrent edit');
      },
    },
  );
  const journal = tempJournal();
  try {
    await assert.rejects(
      publish({ plan: [entry(1, 'old', 'new')], client: remote.client, journalPath: journal.path }),
      (error) => error instanceof PublicationError && /read-back/.test(error.message),
    );
    assert.deepEqual(readJournal(journal.path).at(-1).event, EVENTS.VERIFY_FAILED);
  } finally {
    journal.cleanup();
  }
});

test('partial failure halts, journals the failure, and resume finishes without rewriting', async () => {
  const journal = tempJournal();
  try {
    const plan = [
      entry(1, 'old one', 'new one'),
      entry(2, 'old two', 'new two'),
      entry(3, 'old three', 'new three'),
    ];

    const first = fakeRemote(
      { [`${repo}#1`]: 'old one', [`${repo}#2`]: 'old two', [`${repo}#3`]: 'old three' },
      { failWriteFor: `${repo}#2` },
    );
    await assert.rejects(
      publish({ plan, client: first.client, journalPath: journal.path }),
      PublicationError,
    );
    assert.deepEqual(first.writes, [`${repo}#1`]);
    assert.ok(readJournal(journal.path).some((e) => e.event === EVENTS.WRITE_FAILED));

    // Resume against the same remote state, with the failure cleared.
    const second = fakeRemote({
      [`${repo}#1`]: 'new one',
      [`${repo}#2`]: 'old two',
      [`${repo}#3`]: 'old three',
    });
    const results = await publish({ plan, client: second.client, journalPath: journal.path });
    assert.deepEqual(second.writes, [`${repo}#2`, `${repo}#3`], 'target 1 is not rewritten');
    assert.deepEqual(
      results.map((r) => r.outcome),
      ['resumed-skip', EVENTS.VERIFIED, EVENTS.VERIFIED],
    );
    assert.equal(readJournal(journal.path).filter((e) => e.event === EVENTS.VERIFIED).length, 3);
  } finally {
    journal.cleanup();
  }
});

test('ambiguous write failure: write landed but the call threw; resume treats it as a no-op', async () => {
  const journal = tempJournal();
  try {
    const plan = [entry(1, 'old', 'new')];
    // Gateway timeouts often mean the request was applied even though the client saw an error.
    const ambiguous = fakeRemote({ [`${repo}#1`]: 'old' });
    const realWrite = ambiguous.client.write;
    ambiguous.client.write = async (target, body) => {
      await realWrite(target, body);
      throw new Error('gateway timeout after apply');
    };
    await assert.rejects(
      publish({ plan, client: ambiguous.client, journalPath: journal.path }),
      PublicationError,
    );
    assert.ok(readJournal(journal.path).some((e) => e.event === EVENTS.WRITE_FAILED));

    const resumed = fakeRemote({ [`${repo}#1`]: 'new' });
    const results = await publish({ plan, client: resumed.client, journalPath: journal.path });
    assert.deepEqual(resumed.writes, []);
    assert.equal(results[0].outcome, EVENTS.NOOP);
  } finally {
    journal.cleanup();
  }
});

test('resume after a journaled intent with no outcome rewrites when the body still matches the preimage', async () => {
  // A killed process leaves an intent line and no outcome line; the live body is still the preimage.
  const journal = tempJournal();
  try {
    const plan = [entry(1, 'old', 'new')];
    appendJournal(journal.path, {
      target: `${repo}#1`,
      event: EVENTS.INTENT,
      preimageSha: sha256('old'),
      nextSha: sha256('new'),
    });
    const resumed = fakeRemote({ [`${repo}#1`]: 'old' });
    await publish({ plan, client: resumed.client, journalPath: journal.path });
    assert.deepEqual(resumed.writes, [`${repo}#1`]);
  } finally {
    journal.cleanup();
  }
});

test('write that fails before landing: resume rewrites because the body still matches the preimage', async () => {
  const journal = tempJournal();
  try {
    const plan = [entry(1, 'old', 'new')];
    const crashed = fakeRemote({ [`${repo}#1`]: 'old' });
    crashed.client.write = async () => {
      throw new Error('process killed before request');
    };
    await assert.rejects(
      publish({ plan, client: crashed.client, journalPath: journal.path }),
      PublicationError,
    );

    const resumed = fakeRemote({ [`${repo}#1`]: 'old' });
    await publish({ plan, client: resumed.client, journalPath: journal.path });
    assert.deepEqual(resumed.writes, [`${repo}#1`]);
  } finally {
    journal.cleanup();
  }
});

test('read-back mismatch is journaled as verify-failed and halts the run', async () => {
  const remote = fakeRemote(
    { [`${repo}#1`]: 'old', [`${repo}#2`]: 'old two' },
    { corruptWriteFor: `${repo}#1` },
  );
  const journal = tempJournal();
  try {
    await assert.rejects(
      publish({
        plan: [entry(1, 'old', 'new'), entry(2, 'old two', 'new two')],
        client: remote.client,
        journalPath: journal.path,
      }),
      (error) => {
        assert.ok(error instanceof PublicationError);
        assert.match(error.message, /read-back/);
        return true;
      },
    );
    assert.deepEqual(readJournal(journal.path).at(-1).event, EVENTS.VERIFY_FAILED);
    assert.deepEqual(remote.writes, [`${repo}#1`]);
  } finally {
    journal.cleanup();
  }
});

test('dry run reports planned writes without mutating or journaling', async () => {
  const remote = fakeRemote({ [`${repo}#1`]: 'old', [`${repo}#2`]: 'same' });
  const journal = tempJournal();
  try {
    const results = await publish({
      plan: [entry(1, 'old', 'new'), entry(2, 'same', 'same')],
      client: remote.client,
      journalPath: journal.path,
      dryRun: true,
    });
    assert.deepEqual(remote.writes, []);
    assert.deepEqual(
      results.map((r) => r.outcome),
      ['would-write', EVENTS.NOOP],
    );
    assert.deepEqual(readJournal(journal.path), []);
  } finally {
    journal.cleanup();
  }
});

test('rejects malformed plans and duplicate targets before any read', async () => {
  const remote = fakeRemote({ [`${repo}#1`]: 'old' });
  await assert.rejects(
    publish({
      plan: [{ repo: 'no-slash', number: 1, preimage: '', body: '' }],
      client: remote.client,
    }),
    /owner\/name/,
  );
  await assert.rejects(
    publish({ plan: [entry(1, 'old', 'a'), entry(1, 'old', 'b')], client: remote.client }),
    /more than once/,
  );
});

test('ignores a torn trailing journal line instead of trusting it', async () => {
  const journal = tempJournal();
  try {
    const remote = fakeRemote({ [`${repo}#1`]: 'old' });
    await publish({
      plan: [entry(1, 'old', 'new')],
      client: remote.client,
      journalPath: journal.path,
    });
    appendFileSync(journal.path, '{"target":"acme/widgets#1","event":"verif');
    const events = readJournal(journal.path);
    assert.equal(events.at(-1).event, EVENTS.VERIFIED);
  } finally {
    journal.cleanup();
  }
});

test('gh client reads and writes through gh issue commands with --body-file', async () => {
  const calls = [];
  const exec = (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[1] === 'view') return JSON.stringify({ body: 'live body' });
    return '';
  };
  const client = ghClient({ exec });
  assert.equal(await client.read({ repo, number: 7 }), 'live body');
  await client.write({ repo, number: 7 }, 'next body');
  assert.deepEqual(calls[0], ['gh', 'issue', 'view', '7', '--repo', repo, '--json', 'body']);
  assert.equal(calls[1][0], 'gh');
  assert.deepEqual(calls[1].slice(1, 7), ['issue', 'edit', '7', '--repo', repo, '--body-file']);
  assert.equal(sha256('x').length, 64);
});
