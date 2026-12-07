// The host's preflight checks (#571): what a run needs, checked before any
// sandbox starts. Each check reports one message when it fails; the run stops
// with them all, so a run that cannot work fails in seconds with the reasons.
//
//   tokens      the Claude token and the agents' GH_TOKEN are set in
//               .sandcastle/.env (or the host's environment, as Sandcastle
//               falls back to it), and the host's GitHub credential is set
//   host GitHub the host's credential authenticates and can push, which covers
//               PRs, labels and comments for a collaborator with write access
//   agents      GH_TOKEN can read issues, PRs and Actions runs
//   VM          the Colima VM has the CPUs and memory the run needs
//   image       the sandbox image was built from .sandcastle/Dockerfile
//
// No Sandcastle import here: CI runs this module's tests without an install.

import { createHash } from 'node:crypto';
import type { Host } from './host.ts';
import type { Preflight } from './orchestrator.ts';

/** The image label that records the Dockerfile it was built from. */
export const IMAGE_LABEL = 'sandcastle.dockerfile-sha256';

/** The command that rebuilds the sandbox image with that label. */
const REBUILD_IMAGE = 'pnpm sandcastle:image';

const GiB = 1024 ** 3;

export interface VmSize {
  readonly cpus: number;
  readonly memoryGiB: number;
}

export interface PreflightOptions {
  readonly host: Host;
  /** The text of .sandcastle/.env, or undefined when the file is missing. */
  readonly envFile: string | undefined;
  /** The host's environment: an empty value in the file falls back to it. */
  readonly processEnv: Readonly<Record<string, string | undefined>>;
  /** The text of .sandcastle/Dockerfile. */
  readonly dockerfile: string;
  /** The sandbox image's name. */
  readonly image: string;
  /** The VM size the run needs. */
  readonly vm: VmSize;
}

/**
 * The VM a run needs: every parallel sandbox's cap, plus headroom for the
 * prepare container and the host's own work. The defaults (two sandboxes of 2
 * CPUs and 4 GiB) need 6 CPUs and 12 GiB, the size README.md sets up.
 */
export const requiredVm = (
  parallelSandboxes: number,
  sandbox: { readonly cpus: number; readonly memoryGiB: number },
): VmSize => ({
  cpus: parallelSandboxes * sandbox.cpus + 2,
  memoryGiB: parallelSandboxes * sandbox.memoryGiB + 4,
});

export const dockerfileDigest = (dockerfile: string): string =>
  createHash('sha256').update(dockerfile).digest('hex');

/** KEY=value lines of a dotenv file. Comments are skipped; an empty value is kept. */
export const parseEnvFile = (text: string): Record<string, string> => {
  const values: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const match = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (match) values[match[1] ?? ''] = (match[2] ?? '').trim();
  }
  return values;
};

const detail = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const resizeCommand = (vm: VmSize): string =>
  `colima stop && colima start --cpu ${vm.cpus} --memory ${vm.memoryGiB}`;

// Each check below returns its failure messages; an empty list means it passed.

const claudeTokenProblems = (value: (name: string) => string | undefined): string[] =>
  value('CLAUDE_CODE_OAUTH_TOKEN') === undefined && value('ANTHROPIC_API_KEY') === undefined
    ? [
        'The Claude token is empty. Set CLAUDE_CODE_OAUTH_TOKEN (or ANTHROPIC_API_KEY) in .sandcastle/.env.',
      ]
    : [];

const hostGithubProblems = async (host: Host): Promise<string[]> => {
  // The host's credential is whatever gh uses on the host: GH_TOKEN from its
  // environment, or the stored login.
  const hostToken = await host.run('gh', ['auth', 'token']).then(
    (token) => token.trim() || undefined,
    () => undefined,
  );
  if (hostToken === undefined) {
    return ['The host GitHub credential is missing. Run `gh auth login`.'];
  }
  try {
    const canPush = await host.run('gh', [
      'api',
      'repos/{owner}/{repo}',
      '--jq',
      '.permissions.push',
    ]);
    return canPush.trim() === 'true'
      ? []
      : [
          'The host GitHub credential cannot push to this repository, so it cannot push, open or edit PRs, or edit labels and comments. Use a credential with write access.',
        ];
  } catch (error) {
    return [`The host GitHub credential does not work: ${detail(error)}`];
  }
};

const agentGithubProblems = async (
  host: Host,
  agentToken: string | undefined,
): Promise<string[]> => {
  if (agentToken === undefined) {
    return ["GH_TOKEN, the agents' GitHub token, is empty. Set it in .sandcastle/.env."];
  }
  // Actions: the CI fix reads failed run logs with `gh run view --log-failed`.
  const reads = [
    { path: 'issues?per_page=1', kind: 'issues', grant: 'Issues and Pull requests: read' },
    { path: 'pulls?per_page=1', kind: 'pulls', grant: 'Issues and Pull requests: read' },
    { path: 'actions/runs?per_page=1', kind: 'actions', grant: 'Actions: read' },
  ];
  for (const { path, kind, grant } of reads) {
    try {
      await host.run('gh', ['api', `repos/{owner}/{repo}/${path}`, '--silent'], {
        GH_TOKEN: agentToken,
      });
    } catch (error) {
      return [
        `GH_TOKEN, the agents' token, cannot read ${kind}: ${detail(error)}. Grant it ${grant}.`,
      ];
    }
  }
  return [];
};

const vmProblems = async (host: Host, vm: VmSize): Promise<string[]> => {
  try {
    const listing = await host.run('colima', ['list', '--json']);
    const profile = listing
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map(
        (line) =>
          JSON.parse(line) as { name?: string; status?: string; cpus?: number; memory?: number },
      )
      .find((candidate) => candidate.name === 'default');
    if (profile === undefined) {
      return [`No Colima VM named default. Start it: ${resizeCommand(vm)}`];
    }
    const cpus = profile.cpus ?? 0;
    const memory = profile.memory ?? 0;
    if (cpus >= vm.cpus && memory >= vm.memoryGiB * GiB) return [];
    return [
      `The Colima VM has ${cpus} CPUs and ${Math.round((memory / GiB) * 10) / 10} GiB, and the run needs ${vm.cpus} CPUs and ${vm.memoryGiB} GiB. Resize it: ${resizeCommand(vm)}`,
    ];
  } catch (error) {
    return [`Colima is not available: ${detail(error)}. Start the VM: ${resizeCommand(vm)}`];
  }
};

const imageProblems = async (host: Host, image: string, dockerfile: string): Promise<string[]> => {
  try {
    const label = await host.run('docker', [
      'image',
      'inspect',
      image,
      '--format',
      `{{index .Config.Labels "${IMAGE_LABEL}"}}`,
    ]);
    return label.trim() === dockerfileDigest(dockerfile)
      ? []
      : [
          `The sandbox image ${image} does not match .sandcastle/Dockerfile. Rebuild it: ${REBUILD_IMAGE}`,
        ];
  } catch (error) {
    return [
      `The sandbox image ${image} is not available (${detail(error)}). Build it: ${REBUILD_IMAGE}`,
    ];
  }
};

/** The host's checks, in the order a run needs them. */
export const sandcastlePreflight = ({
  host,
  envFile,
  processEnv,
  dockerfile,
  image,
  vm,
}: PreflightOptions): Preflight => ({
  check: async () => {
    const fileEnv = parseEnvFile(envFile ?? '');
    // Sandcastle drops an empty key from the sandbox env, so a value counts only
    // when it is not empty, in the file or in the host's environment.
    const value = (name: string): string | undefined =>
      [fileEnv[name], processEnv[name]].map((text) => text?.trim()).find((text) => text);

    return [
      ...claudeTokenProblems(value),
      ...(await hostGithubProblems(host)),
      ...(await agentGithubProblems(host, value('GH_TOKEN'))),
      ...(await vmProblems(host, vm)),
      ...(await imageProblems(host, image, dockerfile)),
    ];
  },
});
