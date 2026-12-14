import type { HiringRecommendation } from './types';

export const SCORECARD_CRITERIA = [
  {
    id: 'communication',
    label: 'Communication & Clarity',
    hint: 'Explains decisions and trade-offs clearly in writing and conversation.',
  },
  {
    id: 'craft',
    label: 'Craft & Quality',
    hint: 'Ships work that holds up: correct, consistent and tested.',
  },
  {
    id: 'collaboration',
    label: 'Collaboration',
    hint: 'Works with design, engineering and recruiters without losing context.',
  },
  {
    id: 'ownership',
    label: 'Ownership & Initiative',
    hint: 'Follows problems through and raises risks before they become blockers.',
  },
] as const;

export interface ScorecardInput {
  ratings: Record<string, number>;
  comments: string;
  recommendation?: HiringRecommendation;
}

export interface SavedScorecard extends ScorecardInput {
  savedAt: string;
}

export function isScorecardRating(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= 5;
}
