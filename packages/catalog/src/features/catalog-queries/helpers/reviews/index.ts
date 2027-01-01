import { and, avg, count, desc, eq, sql } from 'drizzle-orm';
import { reviewHelpfulVotes, reviews } from '@findeg/db/schema/catalog';
import type { ID } from '@findeg/db/types';
import { resolveCatalogExecutor, type CatalogExecutor } from '../../../../helpers/database';

export type ReviewRow = typeof reviews.$inferSelect;

export interface ProductReviewFilters {
  page?: number;
  limit?: number;
  rating?: number;
  verifiedOnly?: boolean;
}

export interface ProductReviewSummary {
  averageRating: number;
  totalReviews: number;
  verifiedReviews: number;
  histogram: Record<number, number>;
}

export interface CreateReviewInput {
  productId: number;
  userId: number;
  rating: number;
  comment?: string;
  isVerifiedPurchase?: boolean;
}

export async function getByProductId(
  productId: ID,
  executor?: CatalogExecutor,
): Promise<ReviewRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec
    .select()
    .from(reviews)
    .where(eq(reviews.productId, productId))
    .orderBy(desc(reviews.createdAt));
}

export async function getByProductIdPaginated(
  productId: ID,
  filters?: ProductReviewFilters,
  executor?: CatalogExecutor,
): Promise<{ reviews: ReviewRow[]; total: number }> {
  const exec = await resolveCatalogExecutor(executor);
  const page = Math.max(filters?.page || 1, 1);
  const limit = Math.min(Math.max(filters?.limit || 10, 1), 50);

  const conditions = [eq(reviews.productId, productId)];
  if (filters?.rating) {
    conditions.push(eq(reviews.rating, String(filters.rating)));
  }
  if (filters?.verifiedOnly) {
    conditions.push(eq(reviews.isVerifiedPurchase, true));
  }
  const where = and(...conditions);

  const countRows = await exec.select({ count: count() }).from(reviews).where(where);
  const total = countRows.at(0)?.count ?? 0;

  const reviewsList = await exec
    .select()
    .from(reviews)
    .where(where)
    .orderBy(desc(reviews.createdAt))
    .limit(limit)
    .offset((page - 1) * limit);

  return { reviews: reviewsList, total };
}

export async function getSummaryByProductId(
  productId: ID,
  executor?: CatalogExecutor,
): Promise<ProductReviewSummary> {
  const exec = await resolveCatalogExecutor(executor);
  const stats = await exec
    .select({
      averageRating: avg(reviews.rating),
      totalReviews: count(reviews.id),
      verifiedReviews: count(sql`case when ${reviews.isVerifiedPurchase} = true then 1 end`),
      rating1: count(sql`case when cast(${reviews.rating} as integer) = 1 then 1 end`),
      rating2: count(sql`case when cast(${reviews.rating} as integer) = 2 then 1 end`),
      rating3: count(sql`case when cast(${reviews.rating} as integer) = 3 then 1 end`),
      rating4: count(sql`case when cast(${reviews.rating} as integer) = 4 then 1 end`),
      rating5: count(sql`case when cast(${reviews.rating} as integer) = 5 then 1 end`),
    })
    .from(reviews)
    .where(eq(reviews.productId, productId));

  const result = stats.at(0);
  return {
    averageRating: result?.averageRating ? Number(result.averageRating) : 0,
    totalReviews: result?.totalReviews ?? 0,
    verifiedReviews: result?.verifiedReviews ?? 0,
    histogram: {
      1: result?.rating1 ?? 0,
      2: result?.rating2 ?? 0,
      3: result?.rating3 ?? 0,
      4: result?.rating4 ?? 0,
      5: result?.rating5 ?? 0,
    },
  };
}

export async function getById(reviewId: ID, executor?: CatalogExecutor): Promise<ReviewRow | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(reviews).where(eq(reviews.id, reviewId)).limit(1);
  return rows.at(0) ?? null;
}

export async function getByUserId(userId: ID, executor?: CatalogExecutor): Promise<ReviewRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec
    .select()
    .from(reviews)
    .where(eq(reviews.userId, userId))
    .orderBy(desc(reviews.createdAt));
}

export async function hasUserReviewed(
  productId: ID,
  userId: ID,
  executor?: CatalogExecutor,
): Promise<boolean> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .select({ count: count() })
    .from(reviews)
    .where(and(eq(reviews.productId, productId), eq(reviews.userId, userId)))
    .limit(1);
  return (rows.at(0)?.count ?? 0) > 0;
}

export async function create(
  review: CreateReviewInput,
  executor?: CatalogExecutor,
): Promise<ReviewRow> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .insert(reviews)
    .values({
      productId: review.productId,
      userId: review.userId,
      rating: String(review.rating),
      comment: review.comment,
      isVerifiedPurchase: review.isVerifiedPurchase ?? false,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .returning();
  const created = rows.at(0);
  if (!created) throw new Error('Failed to create review');
  return created;
}

export async function markHelpful(
  reviewId: ID,
  voterKey: string,
  executor?: CatalogExecutor,
): Promise<number> {
  const exec = await resolveCatalogExecutor(executor);
  const existing = await exec
    .select({ id: reviewHelpfulVotes.id })
    .from(reviewHelpfulVotes)
    .where(
      and(eq(reviewHelpfulVotes.reviewId, reviewId), eq(reviewHelpfulVotes.voterKey, voterKey)),
    )
    .limit(1);

  if (existing.length === 0) {
    await exec.insert(reviewHelpfulVotes).values({
      reviewId,
      voterKey,
      createdAt: new Date(),
    });
  }

  const rows = await exec
    .select({ count: count() })
    .from(reviewHelpfulVotes)
    .where(eq(reviewHelpfulVotes.reviewId, reviewId));
  return rows.at(0)?.count ?? 0;
}

export async function recalculateProductAggregates(
  productId: ID,
  executor?: CatalogExecutor,
): Promise<{ rating: number; reviewsCount: number }> {
  const exec = await resolveCatalogExecutor(executor);
  const stats = await exec
    .select({
      rating: avg(reviews.rating),
      count: count(),
    })
    .from(reviews)
    .where(eq(reviews.productId, productId));

  const result = stats.at(0);
  return {
    rating: result?.rating ? Number(result.rating) : 0,
    reviewsCount: result?.count ?? 0,
  };
}
