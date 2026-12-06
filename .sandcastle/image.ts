// Builds the sandbox image from .sandcastle/Dockerfile, labelled with the
// Dockerfile's digest, so the run's preflight can tell a stale image (#571).
//
//   pnpm sandcastle:image
//
// It builds what `sandcastle docker build-image` builds, with the same name and
// the host user's UID and GID, and adds the label.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defaultImageName } from '@ai-hero/sandcastle/sandboxes/docker';
import { dockerfileDigest, IMAGE_LABEL } from './preflight.ts';

const CONTEXT = '.sandcastle';
const dockerfile = readFileSync(`${CONTEXT}/Dockerfile`, 'utf8');
const image = defaultImageName(process.cwd());

const uidArgs = [
  ...(process.getuid ? ['--build-arg', `AGENT_UID=${process.getuid()}`] : []),
  ...(process.getgid ? ['--build-arg', `AGENT_GID=${process.getgid()}`] : []),
];
const build = spawnSync(
  'docker',
  [
    'build',
    '-t',
    image,
    '--label',
    `${IMAGE_LABEL}=${dockerfileDigest(dockerfile)}`,
    ...uidArgs,
    CONTEXT,
  ],
  { stdio: 'inherit' },
);
if (build.status !== 0) {
  console.error(`Building ${image} failed.`);
  process.exitCode = build.status ?? 1;
} else {
  console.log(`Built ${image} from ${CONTEXT}/Dockerfile.`);
}
