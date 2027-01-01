import { connection } from 'next/server';

export const STAGING_BANNER_EN =
  'Staging test site — synthetic data only. Do not enter real personal details.';
export const STAGING_BANNER_AR =
  'موقع تجريبي للاختبار — بيانات اصطناعية فقط. يُرجى عدم إدخال بيانات شخصية حقيقية.';

/**
 * Runtime-evaluated bilingual warning banner rendered only when `APP_ENV === 'staging'`.
 * Calls `connection()` so the check runs per request even with `cacheComponents: true`.
 */
export async function StagingBanner() {
  await connection();
  if (process.env.APP_ENV !== 'staging') {
    return null;
  }

  return (
    <div
      role="status"
      data-testid="staging-banner"
      className="w-full border-b border-amber-500/40 bg-amber-100 px-4 py-2 text-center text-xs font-medium text-amber-950 dark:bg-amber-950 dark:text-amber-100"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-4 gap-y-1">
        <span dir="ltr">{STAGING_BANNER_EN}</span>
        <span aria-hidden="true">•</span>
        <span dir="rtl">{STAGING_BANNER_AR}</span>
      </div>
    </div>
  );
}
