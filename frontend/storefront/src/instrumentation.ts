function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return value.slice(0, end);
}

function buildStartupRevalidateUrl(): string {
  const configured = process.env.STOREFRONT_INTERNAL_URL?.trim();
  const base =
    configured && configured.length > 0
      ? stripTrailingSlashes(configured)
      : `http://127.0.0.1:${process.env.PORT || '3000'}`;
  return `${base}/api/internal/revalidate`;
}

interface StartupEnv {
  readonly APP_ENV?: string;
  readonly REVALIDATE_SECRET: string;
  readonly STAGING_BASIC_AUTH_PASSWORD?: string;
}

function buildStartupHeaders(validatedEnv: StartupEnv): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-revalidate-secret': validatedEnv.REVALIDATE_SECRET,
  };
  if (validatedEnv.APP_ENV === 'staging' && validatedEnv.STAGING_BASIC_AUTH_PASSWORD) {
    const token = Buffer.from(
      `staging:${validatedEnv.STAGING_BASIC_AUTH_PASSWORD}`,
      'utf8',
    ).toString('base64');
    headers.authorization = `Basic ${token}`;
  }
  return headers;
}

async function triggerStartupCatalogRefresh(): Promise<void> {
  const { env } = await import('@findeg/env/backend');
  const url = buildStartupRevalidateUrl();
  const headers = buildStartupHeaders(env);
  const body = JSON.stringify({ scope: 'all' });

  for (let attempt = 1; attempt <= 20; attempt += 1) {
    await new Promise((resolve) =>
      setTimeout(resolve, 250 * attempt > 2000 ? 2000 : 250 * attempt),
    );
    try {
      const response = await fetch(url, { method: 'POST', headers, body });
      if (response.ok) {
        return;
      }
      if (response.status === 401 || response.status === 400) {
        console.error('[instrumentation] Startup catalog refresh rejected', {
          status: response.status,
        });
        return;
      }
    } catch {
      // Server may not be listening yet on early attempts.
    }
  }
  console.warn('[instrumentation] Startup catalog refresh did not complete after retries');
}

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;

  if (process.env.APP_ENV === 'staging') {
    const { assertSyntheticDataMarker } = await import('@findeg/platform');
    await assertSyntheticDataMarker(undefined, process.env.APP_ENV);
  }

  // Fire-and-forget after server listener binds; hits Route Handler so revalidateTag runs in request context.
  void triggerStartupCatalogRefresh().catch((error) => {
    console.warn('[instrumentation] Startup catalog refresh error', error);
  });
}
