// The Tracker port on GitHub, through the host's `gh`.
//
// The frontier is one GraphQL query, not issue search: GitHub silently ignores
// `has:sub-issues` in search, so that filter returns every issue. The query
// returns the facts; the orchestrator applies the rules and logs every skip.

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Host } from './host.ts';
import type {
  CiResult,
  ClosingPr,
  ParentIssue,
  SubIssue,
  Tracker,
  TrackedIssue,
} from './orchestrator.ts';

const ISSUE_FACTS = `fragment facts on Issue {
  number
  title
  state
  labels(first: 50) { nodes { name } }
  authorAssociation
  author { login __typename }
  issueDependenciesSummary { blockedBy }
  subIssuesSummary { total completed }
  assignees { totalCount }
  closedByPullRequestsReferences(first: 20) { nodes { number state headRefName isDraft } }
  parent { number state }
}`;

const READY_ISSUES = `query($owner: String!, $name: String!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    issues(first: 50, after: $endCursor, states: OPEN, labels: ["ready-for-agent"]) {
      pageInfo { hasNextPage endCursor }
      nodes { ...facts }
    }
  }
}
${ISSUE_FACTS}`;

// Every open issue; the specs among them are picked by sub-issue count, since
// search cannot filter on sub-issues.
const OPEN_ISSUES = `query($owner: String!, $name: String!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    issues(first: 50, after: $endCursor, states: OPEN) {
      pageInfo { hasNextPage endCursor }
      nodes { ...facts }
    }
  }
}
${ISSUE_FACTS}`;

const ONE_ISSUE = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { issue(number: $number) { ...facts } }
}
${ISSUE_FACTS}`;

// A spec's tickets: the sub-issues it lists, with their states. One page: a spec
// with more tickets than this is not expected.
const SUB_ISSUES = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) { subIssues(first: 100) { nodes { number title state } } }
  }
}`;

interface IssueNode {
  number: number;
  title: string;
  state: TrackedIssue['state'];
  labels: { nodes: { name: string }[] };
  authorAssociation: string;
  author: { login: string; __typename: string } | null;
  issueDependenciesSummary: { blockedBy: number };
  subIssuesSummary: { total: number; completed: number };
  assignees: { totalCount: number };
  closedByPullRequestsReferences: {
    nodes: { number: number; state: ClosingPr['state']; headRefName: string; isDraft: boolean }[];
  };
  parent: { number: number; state: ParentIssue['state'] } | null;
}

const toTrackedIssue = (node: IssueNode): TrackedIssue => ({
  number: node.number,
  title: node.title,
  state: node.state,
  labels: node.labels.nodes.map((label) => label.name),
  author: node.author && {
    login: node.author.login,
    isBot: node.author.__typename === 'Bot',
    association: node.authorAssociation,
  },
  openBlockers: node.issueDependenciesSummary.blockedBy,
  subIssues: node.subIssuesSummary,
  assignees: node.assignees.totalCount,
  closingPrs: node.closedByPullRequestsReferences.nodes.map((pr) => ({
    number: pr.number,
    state: pr.state,
    head: pr.headRefName,
    draft: pr.isDraft,
  })),
  parent: node.parent ? { number: node.parent.number, state: node.parent.state } : null,
});

// Writes a PR body to a fresh file, for `gh --body-file`.
const writeBodyFile = (body: string): string => {
  const file = join(mkdtempSync(join(tmpdir(), 'sandcastle-pr-')), 'body.md');
  writeFileSync(file, body);
  return file;
};

// `gh` fills {owner} and {repo} from the checkout's remote.
const REPO_FIELDS = ['-F', 'owner={owner}', '-F', 'name={repo}'];

// The required check, as GitHub names it: the `Gate` job of the `CI` workflow.
export const CI_CHECK = 'CI / Gate';
// A CI run takes minutes: its check run is polled, and a result that does not
// come in an hour is reported as unknown.
const CI_POLL_MS = 30_000;
const CI_TIMEOUT_MS = 60 * 60_000;

interface CheckRunFacts {
  readonly status: string;
  readonly conclusion: string | null;
  readonly url: string;
  readonly summary: string;
}

const ciStateOf = (conclusion: string): CiResult['state'] => {
  if (conclusion === 'success') return 'green';
  if (conclusion === 'failure' || conclusion === 'timed_out') return 'red';
  return 'unknown';
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const githubTracker = (host: Host): Tracker => ({
  readyIssues: async () => {
    const out = await host.run('gh', [
      'api',
      'graphql',
      '--paginate',
      ...REPO_FIELDS,
      '-f',
      `query=${READY_ISSUES}`,
      '--jq',
      '.data.repository.issues.nodes[]',
    ]);
    return out
      .split('\n')
      .filter(Boolean)
      .map((line) => toTrackedIssue(JSON.parse(line) as IssueNode));
  },

  openSpecs: async () => {
    const out = await host.run('gh', [
      'api',
      'graphql',
      '--paginate',
      ...REPO_FIELDS,
      '-f',
      `query=${OPEN_ISSUES}`,
      '--jq',
      '.data.repository.issues.nodes[] | select(.subIssuesSummary.total > 0)',
    ]);
    return out
      .split('\n')
      .filter(Boolean)
      .map((line) => toTrackedIssue(JSON.parse(line) as IssueNode));
  },

  issue: async (number) => {
    try {
      const out = await host.run('gh', [
        'api',
        'graphql',
        ...REPO_FIELDS,
        '-F',
        `number=${number}`,
        '-f',
        `query=${ONE_ISSUE}`,
        '--jq',
        '.data.repository.issue',
      ]);
      return toTrackedIssue(JSON.parse(out) as IssueNode);
    } catch (error) {
      if (String(error).includes('Could not resolve to an Issue')) return undefined;
      throw error;
    }
  },

  openPrFor: async (branch) => {
    const url = await host.run('gh', [
      'pr',
      'list',
      '--state',
      'open',
      '--head',
      branch,
      '--json',
      'url',
      '--jq',
      '.[0].url // ""',
    ]);
    return url || undefined;
  },

  // Closed as completed, once its work is in the spec branch. The comment is an
  // argument, not part of a shell command.
  closeIssue: async (number, comment) => {
    await host.run('gh', [
      'issue',
      'close',
      String(number),
      '--reason',
      'completed',
      '--comment',
      comment,
    ]);
  },

  // The body is passed as a file, never interpolated into a command.
  openPr: async ({ head, base, title, body, draft }) => {
    const bodyFile = writeBodyFile(body);
    return host.run('gh', [
      'pr',
      'create',
      '--base',
      base,
      '--head',
      head,
      '--title',
      title,
      '--body-file',
      bodyFile,
      ...(draft ? ['--draft'] : []),
    ]);
  },

  subIssues: async (number) => {
    const out = await host.run('gh', [
      'api',
      'graphql',
      ...REPO_FIELDS,
      '-F',
      `number=${number}`,
      '-f',
      `query=${SUB_ISSUES}`,
      '--jq',
      '.data.repository.issue.subIssues.nodes',
    ]);
    return JSON.parse(out) as SubIssue[];
  },

  // The body is a file, as in openPr. The PR keeps its draft state.
  updatePrBody: async (url, body) => {
    await host.run('gh', ['pr', 'edit', url, '--body-file', writeBodyFile(body)]);
  },

  // The comment is a file, as the body is: it is never interpolated into a command.
  commentPr: async (url, body) => {
    await host.run('gh', ['pr', 'comment', url, '--body-file', writeBodyFile(body)]);
  },

  prBody: async (url) => host.run('gh', ['pr', 'view', url, '--json', 'body', '--jq', '.body']),

  // The comment is a file, as the body is, for an issue with no PR to post on.
  commentIssue: async (number, body) => {
    await host.run('gh', ['issue', 'comment', String(number), '--body-file', writeBodyFile(body)]);
  },

  // The comments' bodies on an issue, oldest first, as a JSON array.
  issueComments: async (number) => {
    const out = await host.run('gh', [
      'issue',
      'view',
      String(number),
      '--json',
      'comments',
      '--jq',
      '[.comments[].body]',
    ]);
    return JSON.parse(out) as string[];
  },

  // The comments' bodies, oldest first, as a JSON array so no line break splits one.
  prComments: async (url) => {
    const out = await host.run('gh', [
      'pr',
      'view',
      url,
      '--json',
      'comments',
      '--jq',
      '[.comments[].body]',
    ]);
    return JSON.parse(out) as string[];
  },

  // The comment is posted first, so the reason is on the issue before the label
  // takes it off the frontier. Both are arguments, never part of a shell command.
  handOver: async (number, comment) => {
    await host.run('gh', [
      'issue',
      'comment',
      String(number),
      '--body-file',
      writeBodyFile(comment),
    ]);
    await host.run('gh', [
      'issue',
      'edit',
      String(number),
      '--remove-label',
      'ready-for-agent',
      '--add-label',
      'ready-for-human',
    ]);
  },

  // A ready PR is left ready; only its body changes.
  markReady: async (url, body) => {
    await host.run('gh', ['pr', 'edit', url, '--body-file', writeBodyFile(body)]);
    const draft = await host.run('gh', [
      'pr',
      'view',
      url,
      '--json',
      'isDraft',
      '--jq',
      '.isDraft',
    ]);
    if (draft === 'true') await host.run('gh', ['pr', 'ready', url]);
  },

  // Polls the commit's latest CI / Gate check run until it completes, or until
  // the timeout. No check run yet counts as still waiting.
  ciGate: async (head) => {
    const deadline = Date.now() + CI_TIMEOUT_MS;
    for (;;) {
      const out = await host.run('gh', [
        'api',
        `repos/{owner}/{repo}/commits/${head}/check-runs?check_name=${encodeURIComponent(CI_CHECK)}&filter=latest`,
        '--jq',
        '.check_runs[-1] // empty | {status, conclusion, url: .html_url, summary: (.output.summary // "")}',
      ]);
      const run = out === '' ? undefined : (JSON.parse(out) as CheckRunFacts);
      if (run?.status === 'completed') {
        const conclusion = run.conclusion ?? 'no conclusion';
        return { state: ciStateOf(conclusion), conclusion, url: run.url, summary: run.summary };
      }
      if (Date.now() >= deadline) {
        return {
          state: 'unknown',
          conclusion: 'no result in time',
          url: run?.url,
          summary: run?.summary ?? '',
        };
      }
      await sleep(CI_POLL_MS);
    }
  },
});
