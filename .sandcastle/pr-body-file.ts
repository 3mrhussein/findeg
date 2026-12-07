// The host's read of the PR writer's body file (#619). The agent runs in the sandbox
// and may leave anything at that path, so the host reads only a regular file of at
// most PR_BODY_MAX_BYTES: a symlink, a FIFO or a device would otherwise be followed
// or block while the host holds the run lock.
//
// No Sandcastle import here: CI runs this module's tests without an install.

import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';

/** The largest body the host reads: 256 KiB. */
export const PR_BODY_MAX_BYTES = 256 * 1024;

const tooLarge = (label: string): Error =>
  new Error(`The PR writer's ${label} is larger than ${PR_BODY_MAX_BYTES} bytes`);

/**
 * Reads the body at `file` as UTF-8. Returns undefined when nothing is there. Throws
 * when the entry is a symlink or another non-regular file, or when it is larger than
 * PR_BODY_MAX_BYTES; `label` names the file in those errors.
 */
export const readPrBodyFile = (file: string, label: string): string | undefined => {
  let stat;
  try {
    stat = lstatSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  if (stat.isSymbolicLink())
    throw new Error(`The PR writer's ${label} is a symlink, not a regular file`);
  if (!stat.isFile()) throw new Error(`The PR writer's ${label} is not a regular file`);
  if (stat.size > PR_BODY_MAX_BYTES) throw tooLarge(label);

  // The lstat can be raced by a swap, so the open refuses a symlink, does not block on
  // a FIFO, and the checks repeat on the open descriptor. The read is capped too: the
  // file may grow after the stat.
  const fd = openSync(
    file,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile()) throw new Error(`The PR writer's ${label} is not a regular file`);
    // One byte more than the cap, so a file that grew past it is detected.
    const buffer = Buffer.alloc(PR_BODY_MAX_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const read = readSync(fd, buffer, length, buffer.length - length, null);
      if (read === 0) break;
      length += read;
    }
    if (length > PR_BODY_MAX_BYTES) throw tooLarge(label);
    return buffer.subarray(0, length).toString('utf8');
  } finally {
    closeSync(fd);
  }
};
