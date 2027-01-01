export type QuoteTokenVerification =
  { ok: true; digest: string; expiresAt: number } | { ok: false; reason: 'invalid' | 'expired' };
