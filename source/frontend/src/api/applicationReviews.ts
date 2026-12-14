import { apiRequest } from './client';
import { SCORECARD_CRITERIA, type ScorecardInput } from '../data/humanScorecard';
import type { HiringRecommendation } from '../data/types';

interface ReviewRecord {
  id: string;
  authorId: string;
  createdAt: string;
}

export interface ApplicationNote extends ReviewRecord {
  body: string;
}

export interface ApplicationScorecard extends ReviewRecord {
  ratings: { criterion: typeof SCORECARD_CRITERIA[number]['id']; rating: number }[];
  comments: string | null;
  recommendation: HiringRecommendation | null;
}

function applicationPath(applicationId: string) {
  return '/applications/' + encodeURIComponent(applicationId);
}

export const applicationReviewsApi = {
  listNotes(applicationId: string, signal: AbortSignal) {
    return apiRequest<ApplicationNote[]>(applicationPath(applicationId) + '/notes', { signal });
  },
  addNote(applicationId: string, body: string, csrfToken: string) {
    return apiRequest<ApplicationNote>(applicationPath(applicationId) + '/notes', { method: 'POST', body: { body }, csrfToken });
  },
  listScorecards(applicationId: string, signal: AbortSignal) {
    return apiRequest<ApplicationScorecard[]>(applicationPath(applicationId) + '/scorecards', { signal });
  },
  addScorecard(applicationId: string, input: ScorecardInput, csrfToken: string, idempotencyKey: string) {
    const body = {
      ratings: SCORECARD_CRITERIA.map(({ id }) => ({ criterion: id, rating: input.ratings[id] })),
      comments: input.comments || null,
      recommendation: input.recommendation ?? null,
    };
    return apiRequest<ApplicationScorecard>(applicationPath(applicationId) + '/scorecards', {
      method: 'POST', body, csrfToken, idempotencyKey,
    });
  },
};
