import { useState } from 'react';
import { mockApplicantsApi } from '../../api/mockApplicants';
import type { ApplicantDetail } from '../../api/applicantReviewTypes';
import type { StaffUser } from '../../api/types';
import { Callout } from '../../components/Callout';
import type { SavedScorecard } from '../../data/humanScorecard';
import type { Application } from '../../data/types';
import { NotesPanel } from './InternalNotes';
import { ScorecardForm } from './Scorecard';

export type ApplicantReviewPanel = 'notes' | 'scorecard';

type MockReview =
  | { kind: 'notes'; notes?: Application['notes'] }
  | { kind: 'scorecard'; scorecard?: SavedScorecard }
  | { kind: 'error'; message: string };

export default function MockApplicantReview({ applicant, user, panel }: {
  applicant: ApplicantDetail;
  user: StaffUser;
  panel: ApplicantReviewPanel;
}) {
  const [review, setReview] = useState<MockReview>(() => {
    try {
      if (panel === 'notes') {
        return {
          kind: 'notes',
          notes: applicant.permissions.canReadNotes ? mockApplicantsApi.getNotes(applicant.id, user) : undefined,
        };
      }
      return { kind: 'scorecard', scorecard: mockApplicantsApi.getScorecard(applicant.id, user) };
    } catch (error) {
      return { kind: 'error', message: error instanceof Error ? error.message : 'The review could not be loaded.' };
    }
  });

  if (review.kind === 'error') {
    return <Callout variant="error" role="alert" title="Could not load the review">{review.message}</Callout>;
  }
  if (review.kind === 'notes') {
    return (
      <NotesPanel
        product
        notes={review.notes}
        onAddNote={applicant.permissions.canAddNote ? (body) => {
          const note = mockApplicantsApi.addNote(applicant.id, body, user);
          if (review.notes) setReview({ kind: 'notes', notes: [note, ...review.notes] });
        } : undefined}
      />
    );
  }
  return (
    <ScorecardForm
      product
      saved={review.scorecard}
      isHiringManager={user.role === 'HiringManager'}
      onSave={(input) => setReview({ kind: 'scorecard', scorecard: mockApplicantsApi.saveScorecard(applicant.id, input, user) })}
    />
  );
}
