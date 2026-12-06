// Retries an attempt once when it fails with a retryable error (#571): a slow
// worktree setup times out once, and that is not yet a failed run.
//
// No Sandcastle import here: CI runs this module's tests without an install.

/**
 * Runs `attempt`. If it throws an error that `retryable` accepts, calls
 * `onRetry` and runs `attempt` once more; a second failure is the result.
 */
export const retryOnce = async <T>(
  attempt: () => Promise<T>,
  retryable: (error: unknown) => boolean,
  onRetry: () => void,
): Promise<T> => {
  try {
    return await attempt();
  } catch (error) {
    if (!retryable(error)) throw error;
    onRetry();
    return attempt();
  }
};
