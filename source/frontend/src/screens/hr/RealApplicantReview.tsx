import { useEffect, useRef, useState } from 'react';
import Button from '@mui/material/Button';
import { applicationReviewsApi, type ApplicationNote, type ApplicationScorecard } from '../../api/applicationReviews';
import { ApiError } from '../../api/client';
import type { ApplicantDetail } from '../../api/applicantReviewTypes';
import type { StaffUser } from '../../api/types';
import { useAuth } from '../../auth/AuthProvider';
import { Callout } from '../../components/Callout';
import { Section } from '../../components/PageHeader';
import { Surface } from '../../components/Surface';
import { SCORECARD_CRITERIA, type SavedScorecard } from '../../data/humanScorecard';
import { formatDate } from '../../data/store';
import { NotesPanel } from './InternalNotes';
import { ScorecardForm } from './Scorecard';
import type { ApplicantReviewPanel } from './MockApplicantReview';

type Review =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'notes'; notes?: ApplicationNote[] }
  | { kind: 'scorecard'; cards: ApplicationScorecard[] };

function toSavedScorecard(card: ApplicationScorecard): SavedScorecard {
  return {
    ratings: Object.fromEntries(card.ratings.map(({ criterion, rating }) => [criterion, rating])),
    comments: card.comments ?? '',
    recommendation: card.recommendation ?? undefined,
    savedAt: card.createdAt,
  };
}

export default function RealApplicantReview({ applicant, user, panel }: {
  applicant: ApplicantDetail;
  user: StaffUser;
  panel: ApplicantReviewPanel;
}) {
  const { csrfToken, refreshSession } = useAuth();
  const [review, setReview] = useState<Review>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const pendingScorecard = useRef<{ payload: string; key: string } | null>(null);
  const applicationId = applicant.id;
  const { canReadNotes, canAddNote } = applicant.permissions;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result: Review = panel === 'notes'
          ? { kind: 'notes', notes: canReadNotes ? await applicationReviewsApi.listNotes(applicationId, controller.signal) : undefined }
          : { kind: 'scorecard', cards: await applicationReviewsApi.listScorecards(applicationId, controller.signal) };
        if (!controller.signal.aborted) setReview(result);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) void refreshSession();
        setReview({ kind: 'error', message: error instanceof Error ? error.message : 'The review could not be loaded.' });
      }
    }
    void load();
    return () => controller.abort();
  }, [applicationId, attempt, canReadNotes, panel, refreshSession]);

  const signedToken = () => {
    if (!csrfToken) throw new Error('Sign in again before saving.');
    return csrfToken;
  };
  const authorName = (id: string) => id === user.id ? user.name : id;

  if (review.kind === 'loading') return <p role="status">Loading review…</p>;
  if (review.kind === 'error') {
    return (
      <Callout variant="error" role="alert" title="Could not load the review"
        action={<Button onClick={() => { setReview({ kind: 'loading' }); setAttempt((value) => value + 1); }}>Retry</Button>}>
        {review.message}
      </Callout>
    );
  }
  if (review.kind === 'notes') {
    return (
      <NotesPanel product
        notes={review.notes?.map((note) => ({ ...note, author: authorName(note.authorId) }))}
        onAddNote={canAddNote ? async (body) => {
          const note = await applicationReviewsApi.addNote(applicationId, body, signedToken());
          setReview((current) => current.kind === 'notes' && current.notes
            ? { kind: 'notes', notes: [note, ...current.notes] }
            : current);
        } : undefined}
      />
    );
  }

  const mine = review.cards.find((card) => card.authorId === user.id);
  return (
    <>
      <ScorecardForm product saved={mine ? toSavedScorecard(mine) : undefined}
        isHiringManager={user.role === 'HiringManager'} onSave={async (input) => {
          const payload = JSON.stringify(input);
          if (pendingScorecard.current?.payload !== payload) {
            pendingScorecard.current = { payload, key: crypto.randomUUID() };
          }
          const card = await applicationReviewsApi.addScorecard(applicationId, input, signedToken(), pendingScorecard.current.key);
          pendingScorecard.current = null;
          setReview((current) => current.kind === 'scorecard'
            ? { kind: 'scorecard', cards: [card, ...current.cards.filter((item) => item.id !== card.id)] }
            : current);
        }} />
      <Section title="Scorecard history" id="scorecard-history">
        {review.cards.length === 0 && <p>No scorecards yet.</p>}
        {review.cards.map((card) => {
          const { ratings } = toSavedScorecard(card);
          return (
            <Surface key={card.id} padding="12px 16px">
              <p>{authorName(card.authorId)} · {formatDate(card.createdAt)}</p>
              <ul>{SCORECARD_CRITERIA.map(({ id, label }) => <li key={id}>{label} · {ratings[id]}/5</li>)}</ul>
              {card.recommendation && <p>{card.recommendation}</p>}
              {card.comments && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{card.comments}</p>}
            </Surface>
          );
        })}
      </Section>
    </>
  );
}
