// The Tracker port on GitHub, through the host's `gh`.
//
// The frontier is one GraphQL query, not issue search: GitHub silently ignores
// `has:sub-issues` in search, so that filter returns every issue. The query
// returns the facts; the orchestrator applies the rules and logs every skip.

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Host } from './host.ts';
import type { ClosingPr, ParentIssue, Tracker, TrackedIssue } from './orchestrator.ts';

const ISSUE_FACTS = `fragment facts on Issue {
  number
  title
  labels(first: 50) { nodes { name } }
  authorAssociation
  author { login __typename }
  issueDependenciesSummary { blockedBy }
  subIssuesSummary { total completed }
  assignees { totalCount }
  closedByPullRequestsReferences(first: 20) { nodes { number state headRefName } }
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

const ONE_ISSUE = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { issue(number: $number) { ...facts } }
}
${ISSUE_FACTS}`;

interface IssueNode {
  number: number;
  title: string;
  labels: { nodes: { name: string }[] };
  authorAssociation: string;
  author: { login: string; __typename: string } | null;
  issueDependenciesSummary: { blockedBy: number };
  subIssuesSummary: { total: number; completed: number };
  assignees: { totalCount: number };
  closedByPullRequestsReferences: {
    nodes: { number: number; state: ClosingPr['state']; headRefName: string }[];
  };
  parent: { number: number; state: ParentIssue['state'] } | null;
}

const toTrackedIssue = (node: IssueNode): TrackedIssue => ({
  number: node.number,
  title: node.title,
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
});
