import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const connectionMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('next/server', () => ({ connection: connectionMock }));

import { STAGING_BANNER_AR, STAGING_BANNER_EN, StagingBanner } from './StagingBanner';

describe('StagingBanner (storefront)', () => {
  const originalAppEnv = process.env.APP_ENV;

  afterEach(() => {
    if (originalAppEnv === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = originalAppEnv;
    connectionMock.mockClear();
  });

  it('renders bilingual English and Arabic warning copy when APP_ENV is staging', async () => {
    process.env.APP_ENV = 'staging';
    const element = await StagingBanner();
    render(element);

    expect(connectionMock).toHaveBeenCalledTimes(1);
    const banner = screen.getByTestId('staging-banner');
    expect(banner).toHaveTextContent(STAGING_BANNER_EN);
    expect(banner).toHaveTextContent(STAGING_BANNER_AR);
  });

  it('renders nothing outside staging', async () => {
    process.env.APP_ENV = 'production';
    expect(await StagingBanner()).toBeNull();

    process.env.APP_ENV = 'local';
    expect(await StagingBanner()).toBeNull();
  });
});
