// The host's preflight checks, with a fake host: no GitHub, Colima, Docker or
// network. Run with `node --test '.sandcastle/*.test.ts'`.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Host } from './host.ts';
import { dockerfileDigest, parseEnvFile, requiredVm, sandcastlePreflight } from './preflight.ts';

const GiB = 1024 ** 3;
const DOCKERFILE = 'FROM node:22-bookworm\n';
const IMAGE = 'sandcastle:findeg';
const VM = { cpus: 6, memoryGiB: 12 };

type Env = Readonly<Record<string, string>> | undefined;

// A host whose commands answer from `handler`. A handler that throws is a
// command that failed, as Host.run reports it.
const fakeHost = (handler: (command: string, args: string[], env: Env) => string): Host => ({
  run: async (command, args, env) => handler(command, [...args], env),
  assertUnchanged: () => {},
});

interface Scenario {
  /** `gh auth token`: the host's credential, or '' for none. */
  hostToken: string;
  /** `gh api repos/... --jq .permissions.push`, or the error gh reports. */
  pushAnswer: string | Error;
  /** A GitHub read of issues or PRs as the agents' token (GH_TOKEN), or the error gh reports. */
  agentRead: 'ok' | Error;
  /** A read of the Actions runs as the agents' token, or the error gh reports. */
  agentActionsRead: 'ok' | Error;
  /** `colima list --json`, or the error colima reports. */
  colima: string | Error;
  /** The image's dockerfile label, or the error docker reports. */
  imageLabel: string | Error;
  envFile: string | undefined;
  processEnv: Record<string, string | undefined>;
}

const colimaLine = (cpus: number, memoryGiB: number, status = 'Running') =>
  JSON.stringify({ name: 'default', status, cpus, memory: memoryGiB * GiB, runtime: 'docker' });

const healthy = (): Scenario => ({
  hostToken: 'host-token',
  pushAnswer: 'true',
  agentRead: 'ok',
  agentActionsRead: 'ok',
  colima: colimaLine(6, 12),
  imageLabel: dockerfileDigest(DOCKERFILE),
  envFile: 'CLAUDE_CODE_OAUTH_TOKEN=claude\nGH_TOKEN=agent\n',
  processEnv: {},
});

const runChecks = (scenario: Scenario): Promise<readonly string[]> => {
  const host = fakeHost((command, args, env) => {
    const line = [command, ...args].join(' ');
    if (line === 'gh auth token') {
      if (scenario.hostToken === '') throw new Error('gh: not logged in');
      return scenario.hostToken;
    }
    if (line === 'gh api repos/{owner}/{repo} --jq .permissions.push') {
      if (scenario.pushAnswer instanceof Error) throw scenario.pushAnswer;
      return scenario.pushAnswer;
    }
    if (command === 'gh' && args[0] === 'api' && args.includes('--silent')) {
      if (env?.GH_TOKEN === undefined) throw new Error('the agents check ran without GH_TOKEN');
      const read = args[1]?.includes('/actions/') ? scenario.agentActionsRead : scenario.agentRead;
      if (read instanceof Error) throw read;
      return '';
    }
    if (line === 'colima list --json') {
      if (scenario.colima instanceof Error) throw scenario.colima;
      return scenario.colima;
    }
    if (command === 'docker' && args[0] === 'image') {
      if (scenario.imageLabel instanceof Error) throw scenario.imageLabel;
      return scenario.imageLabel;
    }
    throw new Error(`unexpected command: ${line}`);
  });
  return sandcastlePreflight({
    host,
    envFile: scenario.envFile,
    processEnv: scenario.processEnv,
    dockerfile: DOCKERFILE,
    image: IMAGE,
    vm: VM,
  }).check();
};

const withEnvFile = (envFile: string | undefined): Scenario => ({ ...healthy(), envFile });

describe('parseEnvFile', () => {
  it('reads KEY=value lines, keeps empty values, and skips comments', () => {
    assert.deepEqual(parseEnvFile('# GH_HOST=x\nGH_TOKEN=\nCLAUDE_CODE_OAUTH_TOKEN=abc \n'), {
      GH_TOKEN: '',
      CLAUDE_CODE_OAUTH_TOKEN: 'abc',
    });
  });
});

describe('requiredVm', () => {
  it('is 6 CPUs and 12 GiB for two sandboxes of 2 CPUs and 4 GiB', () => {
    assert.deepEqual(requiredVm(2, { cpus: 2, memoryGiB: 4 }), { cpus: 6, memoryGiB: 12 });
  });

  it('grows with the parallel sandboxes', () => {
    assert.deepEqual(requiredVm(3, { cpus: 2, memoryGiB: 4 }), { cpus: 8, memoryGiB: 16 });
  });
});

describe('the tokens', () => {
  it('passes when every token is set', async () => {
    assert.deepEqual(await runChecks(healthy()), []);
  });

  it('names the Claude token when it is empty everywhere', async () => {
    const problems = await runChecks(withEnvFile('CLAUDE_CODE_OAUTH_TOKEN=\nGH_TOKEN=agent\n'));
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? '', /CLAUDE_CODE_OAUTH_TOKEN/);
  });

  it('accepts an Anthropic API key instead of the OAuth token', async () => {
    const scenario = withEnvFile('ANTHROPIC_API_KEY=key\nGH_TOKEN=agent\n');
    assert.deepEqual(await runChecks(scenario), []);
  });

  it('names the agents token when it is missing from the file and the host', async () => {
    const problems = await runChecks(withEnvFile('CLAUDE_CODE_OAUTH_TOKEN=claude\nGH_TOKEN=\n'));
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? '', /GH_TOKEN/);
    assert.match(problems[0] ?? '', /agents/);
  });

  it('takes an empty file value from the host environment, as Sandcastle does', async () => {
    const scenario = {
      ...withEnvFile('CLAUDE_CODE_OAUTH_TOKEN=\nGH_TOKEN=\n'),
      processEnv: { CLAUDE_CODE_OAUTH_TOKEN: 'claude', GH_TOKEN: 'agent' },
    };
    assert.deepEqual(await runChecks(scenario), []);
  });
});

describe('the host GitHub credential', () => {
  it('names it when there is none', async () => {
    const problems = await runChecks({ ...healthy(), hostToken: '' });
    assert.ok(problems.some((problem) => /host GitHub credential is missing/.test(problem)));
    assert.ok(problems.some((problem) => /gh auth login/.test(problem)));
  });

  it('names it when its authentication fails, with the reason gh gives', async () => {
    const problems = await runChecks({
      ...healthy(),
      pushAnswer: new Error('gh api failed with exit code 1: HTTP 401: Bad credentials'),
    });
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? '', /host GitHub credential does not work/);
    assert.match(problems[0] ?? '', /HTTP 401/);
  });

  it('names it when it cannot push, and so cannot open or edit PRs or edit labels', async () => {
    const problems = await runChecks({ ...healthy(), pushAnswer: 'false' });
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? '', /host GitHub credential cannot push/);
  });
});

describe('the agents GitHub token', () => {
  it('names it when it cannot read issues and PRs', async () => {
    const problems = await runChecks({
      ...healthy(),
      agentRead: new Error('HTTP 403: Resource not accessible'),
    });
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? '', /GH_TOKEN/);
    assert.match(problems[0] ?? '', /cannot read/);
  });

  it('passes when it can read issues, PRs and Actions', async () => {
    assert.deepEqual(await runChecks(healthy()), []);
  });

  it('names Actions: read when it cannot read the Actions runs', async () => {
    const problems = await runChecks({
      ...healthy(),
      agentActionsRead: new Error('HTTP 403: Resource not accessible by personal access token'),
    });
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? '', /GH_TOKEN/);
    assert.match(problems[0] ?? '', /actions/);
    assert.match(problems[0] ?? '', /Actions: read/);
  });
});

describe('the Colima VM', () => {
  it('passes at the configured size and above', async () => {
    assert.deepEqual(await runChecks({ ...healthy(), colima: colimaLine(8, 16) }), []);
  });

  it('fails a VM smaller than configured, with the resize command', async () => {
    const problems = await runChecks({ ...healthy(), colima: colimaLine(2, 4) });
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? '', /2 CPUs and 4 GiB/);
    assert.ok(problems[0]?.includes('colima stop && colima start --cpu 6 --memory 12'));
  });

  it('fails a VM short of memory only', async () => {
    const problems = await runChecks({ ...healthy(), colima: colimaLine(6, 8) });
    assert.equal(problems.length, 1);
    assert.ok(problems[0]?.includes('colima stop && colima start --cpu 6 --memory 12'));
  });

  it('names Colima when it is not available', async () => {
    const problems = await runChecks({ ...healthy(), colima: new Error('colima: not found') });
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? '', /Colima/);
  });
});

describe('the sandbox image', () => {
  it('passes when its label matches the Dockerfile', async () => {
    assert.deepEqual(await runChecks(healthy()), []);
  });

  it('says how to rebuild it when its label differs from the Dockerfile', async () => {
    const problems = await runChecks({ ...healthy(), imageLabel: 'stale' });
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? '', /does not match/);
    assert.ok(problems[0]?.includes('pnpm sandcastle:image'));
  });

  it('says how to build it when it is missing', async () => {
    const problems = await runChecks({
      ...healthy(),
      imageLabel: new Error('No such image: sandcastle:findeg'),
    });
    assert.equal(problems.length, 1);
    assert.ok(problems[0]?.includes('pnpm sandcastle:image'));
  });
});

describe('all checks', () => {
  it('reports every failed check, not only the first', async () => {
    const problems = await runChecks({
      ...healthy(),
      envFile: 'CLAUDE_CODE_OAUTH_TOKEN=\nGH_TOKEN=\n',
      colima: colimaLine(2, 4),
      imageLabel: 'stale',
    });
    assert.equal(problems.length, 4);
  });
});
