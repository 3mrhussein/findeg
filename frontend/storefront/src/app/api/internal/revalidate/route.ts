import { timingSafeEqual } from 'node:crypto';
import { revalidateTag } from 'next/cache';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { env } from '@findeg/env/backend';

const RevalidatePayloadSchema = z.object({
  scope: z.enum(['products', 'taxonomy', 'all']),
  productIds: z.array(z.number().int().positive()).optional(),
});

/**
 * Constant-time comparison with zero-padding so mismatched lengths do not short-circuit
 * and we avoid hashing secrets (CodeQL-safe).
 */
export function verifyRevalidateSecret(provided: string | null, expected: string): boolean {
  if (!provided || !expected) return false;
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const maxLen = Math.max(providedBuf.length, expectedBuf.length);
  const paddedProvided = Buffer.alloc(maxLen);
  const paddedExpected = Buffer.alloc(maxLen);
  providedBuf.copy(paddedProvided);
  expectedBuf.copy(paddedExpected);
  return (
    timingSafeEqual(paddedProvided, paddedExpected) && providedBuf.length === expectedBuf.length
  );
}

export function resolveRevalidateTags(payload: z.infer<typeof RevalidatePayloadSchema>): string[] {
  const tags = new Set<string>();
  const productIds = payload.productIds ?? [];

  if (payload.scope === 'products') {
    tags.add('catalog:products');
    for (const id of productIds) {
      tags.add(`catalog:product:${String(id)}`);
    }
  } else if (payload.scope === 'taxonomy') {
    tags.add('catalog:taxonomy');
    tags.add('catalog:products');
  } else {
    tags.add('catalog:products');
    tags.add('catalog:taxonomy');
    for (const id of productIds) {
      tags.add(`catalog:product:${String(id)}`);
    }
  }

  return [...tags];
}

export async function POST(request: Request): Promise<NextResponse> {
  const providedSecret = request.headers.get('x-revalidate-secret');
  if (!verifyRevalidateSecret(providedSecret, env.REVALIDATE_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = RevalidatePayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid payload', issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const tags = resolveRevalidateTags(parsed.data);
  for (const tag of tags) {
    revalidateTag(tag, { expire: 0 });
  }

  return NextResponse.json({ revalidated: true, tags });
}
