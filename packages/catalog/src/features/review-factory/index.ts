/**
 * Review Services Factory
 */
import type { IReviewService } from '../review-i-review-service/types';
import { ReviewService, type ReviewServicePorts } from '../review-review-service/index';

/**
 * Create review services with optional purchase-verification port.
 */
export function createReviewServices(ports?: ReviewServicePorts): { reviews: IReviewService } {
  return {
    reviews: new ReviewService(ports),
  };
}
