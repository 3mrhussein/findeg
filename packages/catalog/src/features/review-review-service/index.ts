import type { ID } from '@findeg/db/types';
import type {
  CreateReviewInput,
  IReviewService,
  ProductReviewListResult,
  ProductReviewQuery,
  ReviewEligibility,
} from '../review-i-review-service/types';
import type { Review } from '../review-review/index';
import { reviewQueries } from '../catalog-queries';

/**
 * Port supplied by L5/app composition so Catalog never depends on `@findeg/orders`.
 */
export type HasPurchasedProductPort = (userId: ID, productId: ID) => Promise<boolean>;

export interface ReviewServicePorts {
  hasPurchasedProduct?: HasPurchasedProductPort;
}

const defaultHasPurchasedProduct: HasPurchasedProductPort = () => Promise.resolve(false);

/**
 * ReviewService handles storefront review queries and mutations.
 */
export class ReviewService implements IReviewService {
  private readonly hasPurchasedProduct: HasPurchasedProductPort;

  constructor(ports: ReviewServicePorts = {}) {
    this.hasPurchasedProduct = ports.hasPurchasedProduct ?? defaultHasPurchasedProduct;
  }
  /**
   * Returns paginated product reviews with aggregate summary.
   */
  async getProductReviews(
    productId: ID,
    query: ProductReviewQuery = {},
  ): Promise<ProductReviewListResult> {
    const page = Math.max(query.page || 1, 1);
    const limit = Math.min(Math.max(query.limit || 10, 1), 50);

    const [result, summary] = await Promise.all([
      reviewQueries.getByProductIdPaginated(productId, {
        page,
        limit,
        rating: query.rating,
        verifiedOnly: query.verified,
      }),
      reviewQueries.getSummaryByProductId(productId),
    ]);

    return {
      reviews: result.reviews.map((r) => ({
        ...r,
        rating: Number(r.rating),
      })) as Review[],
      total: result.total,
      page,
      limit,
      summary: this.normalizeSummary(summary),
    };
  }

  /**
   * Evaluates whether the current user can write a review for a product.
   */
  async getEligibility(productId: ID, userId?: ID): Promise<ReviewEligibility> {
    if (!userId) {
      return {
        loggedIn: false,
        hasPurchased: false,
        alreadyReviewed: false,
        canWriteReview: false,
      };
    }

    const [hasPurchased, alreadyReviewed] = await Promise.all([
      this.hasPurchasedProduct(userId, productId),
      reviewQueries.hasUserReviewed(productId, userId),
    ]);

    return {
      loggedIn: true,
      hasPurchased,
      alreadyReviewed,
      canWriteReview: hasPurchased && !alreadyReviewed,
    };
  }

  /**
   * Creates a verified product review and refreshes product aggregates.
   */
  async createReview(input: CreateReviewInput): Promise<Review> {
    const rating = input.rating;
    if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
      throw new Error('REVIEW_INVALID_RATING');
    }

    const eligibility = await this.getEligibility(input.productId, input.userId);
    if (!eligibility.hasPurchased) {
      throw new Error('REVIEW_PURCHASE_REQUIRED');
    }
    if (eligibility.alreadyReviewed) {
      throw new Error('REVIEW_ALREADY_SUBMITTED');
    }

    const created = await reviewQueries.create({
      productId: input.productId,
      userId: input.userId,
      rating: input.rating,
      comment: input.comment?.trim() || undefined,
      isVerifiedPurchase: true,
    });

    await reviewQueries.recalculateProductAggregates(input.productId);
    return {
      ...created,
      rating: Number(created.rating),
    } as Review;
  }

  /**
   * Marks a review as helpful once per voter identity.
   */
  async markHelpful(reviewId: ID, voterKey: string): Promise<number> {
    if (!voterKey.trim()) {
      throw new Error('REVIEW_INVALID_VOTER');
    }
    return reviewQueries.markHelpful(reviewId, voterKey.trim());
  }

  /**
   * Guarantees complete histogram buckets in API responses.
   */
  private normalizeSummary(
    summary: reviewQueries.ProductReviewSummary,
  ): reviewQueries.ProductReviewSummary {
    const histogram: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (let i = 1; i <= 5; i += 1) {
      histogram[i] = summary.histogram[i] || 0;
    }
    return {
      ...summary,
      histogram,
    };
  }
}
