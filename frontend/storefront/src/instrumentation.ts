export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.APP_ENV !== 'staging') return;

  const { assertSyntheticDataMarker } = await import('@findeg/platform');
  await assertSyntheticDataMarker(undefined, process.env.APP_ENV);
}
