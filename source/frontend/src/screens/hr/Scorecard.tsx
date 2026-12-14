import { useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ScreenLink as RouterLink, useScreenSearchParams } from '../../routing';
import Button from '@mui/material/Button';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import FormControlLabel from '@mui/material/FormControlLabel';
import MenuItem from '@mui/material/MenuItem';
import { ApplicantHeader } from '../../components/ApplicantHeader';
import { HrShell } from '../../components/AppShell';
import { Surface } from '../../components/Surface';
import { Field } from '../../components/FormField';
import { Callout } from '../../components/Callout';
import { formatDate, useDemo } from '../../data/store';
import { canDemoManagerReview, SCORECARD_DEMO_MANAGER } from '../../data/fixtures';
import { HIRING_RECOMMENDATIONS, type HiringRecommendation } from '../../data/types';
import { SCORECARD_CRITERIA, isScorecardRating, type SavedScorecard, type ScorecardInput } from '../../data/humanScorecard';
import { tokens } from '../../theme';

const SCALE = [
  { value: '1', label: 'Needs improvement' },
  { value: '2', label: 'Below' },
  { value: '3', label: 'Meets' },
  { value: '4', label: 'Exceeds' },
  { value: '5', label: 'Outstanding' },
] as const;

export function Scorecard() {
  const { applications, jobs, saveScorecard } = useDemo();
  const [searchParams] = useScreenSearchParams();
  const location = useLocation();
  const state = searchParams.get('state');
  const isHiringManager = state === 'hiring-manager' || location.pathname.startsWith('/hiring-manager/');
  const application =
    applications.find((item) => item.id === (searchParams.get('application') ?? (isHiringManager ? 'APP-1046' : 'APP-1041'))) ??
    (isHiringManager ? undefined : applications.find((item) => item.id === 'APP-1041') ?? applications[0]);
  const job = jobs.find((item) => item.id === application?.jobId);
  if (!application || (isHiringManager && !canDemoManagerReview(application, job))) {
    return (
      <HrShell breadcrumb="Scorecard" hiringManagerName={isHiringManager ? SCORECARD_DEMO_MANAGER : undefined}>
        <Callout variant="warning" title="Scorecard unavailable">
          Hiring Managers can review shortlisted applicants for their assigned jobs.
        </Callout>
      </HrShell>
    );
  }

  return (
    <ApplicantHeader application={application} job={job} active="scorecard" hiringManagerName={isHiringManager ? SCORECARD_DEMO_MANAGER : undefined}>
      <ScorecardForm
        key={`${application.id}:${state ?? ''}`}
        saved={isHiringManager ? application.hiringManagerScorecard : application.scorecard ?? undefined}
        isHiringManager={isHiringManager}
        incomplete={state === 'incomplete'}
        backLink={isHiringManager ? undefined : `/screens/SCR-17?application=${application.id}`}
        onSave={({ ratings, comments, recommendation }) => saveScorecard(application.id, ratings, comments, recommendation)}
      />
    </ApplicantHeader>
  );
}

function criterionLabel(label: string, product: boolean) {
  return product ? label : label[0] + label.slice(1).toLowerCase();
}

export function ScorecardForm({ saved, onSave, isHiringManager, incomplete = false, product = false, backLink }: {
  saved?: SavedScorecard;
  onSave: (input: ScorecardInput) => void | Promise<void>;
  isHiringManager: boolean;
  incomplete?: boolean;
  product?: boolean;
  backLink?: string;
}) {
  const [ratings, setRatings] = useState<Record<string, string>>(() => {
    return Object.fromEntries(Object.entries(saved?.ratings ?? {}).map(([key, value]) => [key, String(value)]));
  });
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const [comments, setComments] = useState(saved?.comments ?? '');
  const [recommendation, setRecommendation] = useState<HiringRecommendation | ''>(
    saved?.recommendation ?? '',
  );
  const [attempted, setAttempted] = useState(incomplete);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const missing = SCORECARD_CRITERIA.filter((criterion) => !isScorecardRating(Number(ratings[criterion.id])));
  const missingComments = isHiringManager && !comments.trim();
  const missingRecommendation = isHiringManager && !recommendation;
  const hasError = missing.length > 0 || missingComments || missingRecommendation;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saveLock.current) return;
    setAttempted(true);
    setSavedMessage(null);
    setSaveError(null);
    if (hasError) return;
    saveLock.current = true;
    setSaving(true);
    try {
      await onSave({
        ratings: Object.fromEntries(SCORECARD_CRITERIA.map(({ id }) => [id, Number(ratings[id])])),
        comments: comments.trim(),
        recommendation: recommendation || undefined,
      });
      setSavedMessage('Scorecard saved. The application status is unchanged.');
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'The scorecard could not be saved.');
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  };

  const recommendationField = (isHiringManager || product) && (
    <Field
      id="scorecard-recommendation"
      label={isHiringManager ? 'Recommendation' : 'Recommendation (optional)'}
      select
      required={isHiringManager}
      value={recommendation}
      disabled={saving}
      onChange={(event) => setRecommendation(event.target.value as HiringRecommendation | '')}
      error={attempted && missingRecommendation}
      helperText={attempted && missingRecommendation ? 'Choose one recommendation.' : 'Choose one recommendation for this applicant.'}
    >
      {!isHiringManager && <MenuItem value="">None</MenuItem>}
      {HIRING_RECOMMENDATIONS.map((option) => <MenuItem key={option} value={option}>{option}</MenuItem>)}
    </Field>
  );

  return (
      <div style={{ maxWidth: 820 }}>
        <p style={{ margin: product ? '0 0 18px' : '0 0 6px', fontSize: 14.5, color: tokens.textSecondary }}>
          Rate each criterion from 1 to 5. Saving a scorecard does not change the application status.
        </p>
        {!product && <p style={{ margin: '0 0 18px', fontSize: 12.5, color: tokens.textMuted }}>
          Criteria and the 1–5 scale are illustrative for this prototype; the approved scorecard rubric is
          still open.
        </p>}

        {savedMessage ? (
          <div style={{ marginBottom: 18 }}>
            <Callout variant="success" role="status" title="Scorecard saved">
              {savedMessage}{' '}
              {backLink && <RouterLink to={backLink}>Back to the applicant</RouterLink>}
            </Callout>
          </div>
        ) : null}

        {saveError && <Callout variant="error" role="alert" title="Could not save the scorecard">{saveError}</Callout>}

        {attempted && hasError ? (
          <div style={{ marginBottom: 18 }}>
            <Callout variant="error" role="alert" title={isHiringManager ? 'Complete the required fields' : `Rate ${missing.length} more ${missing.length === 1 ? 'criterion' : 'criteria'}`}>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                {missing.map((criterion) => (
                  <li key={criterion.id}>{criterionLabel(criterion.label, product)}</li>
                ))}
                {missingComments && <li>Enter supporting comments.</li>}
                {missingRecommendation && <li>Choose one recommendation.</li>}
              </ul>
            </Callout>
          </div>
        ) : null}

        <form noValidate onSubmit={submit}>
          {isHiringManager && (
            <div style={{ display: 'grid', gap: 14, marginBottom: 18 }}>
              {recommendationField}
              <Field
                id="scorecard-comments"
                label="Supporting comments"
                required
                multiline
                minRows={2}
                value={comments}
                disabled={saving}
                onChange={(event) => setComments(event.target.value)}
                error={attempted && missingComments}
                helperText={attempted && missingComments ? 'Enter supporting comments.' : 'Explain the ratings and recommendation.'}
              />
            </div>
          )}
          <div style={{ display: 'grid', gap: 14 }}>
            {SCORECARD_CRITERIA.map((criterion) => (
              <Surface key={criterion.id} padding="16px 18px">
                <fieldset disabled={saving}
                  style={{ border: 'none', margin: 0, padding: 0 }}
                  aria-describedby={`${criterion.id}-hint`}
                >
                  <legend style={{ fontSize: 14.5, fontWeight: 600, padding: 0 }}>{criterionLabel(criterion.label, product)}</legend>
                  <p id={`${criterion.id}-hint`} style={{ margin: '4px 0 10px', fontSize: 12.5, color: tokens.textMuted }}>
                    {criterion.hint}
                  </p>
                  <RadioGroup
                    row
                    name={`rating-${criterion.id}`}
                    value={ratings[criterion.id] ?? ''}
                    aria-required={product ? true : undefined}
                    onChange={(event) =>
                      setRatings({ ...ratings, [criterion.id]: event.target.value })
                    }
                    sx={{ gap: '2px 10px' }}
                  >
                    {SCALE.map((option) => (
                      <FormControlLabel
                        key={option.value}
                        value={option.value}
                        control={<Radio size="small" />}
                        label={
                          <span style={{ fontSize: 13.5 }}>
                            <strong className="tabular">{option.value}</strong> {option.label}
                          </span>
                        }
                        sx={{ marginRight: 0 }}
                      />
                    ))}
                  </RadioGroup>
                  {attempted && !isScorecardRating(Number(ratings[criterion.id])) ? (
                    <p role="alert" style={{ margin: '6px 0 0', fontSize: 13, color: tokens.danger }}>
                      Choose a rating for this criterion.
                    </p>
                  ) : null}
                </fieldset>
              </Surface>
            ))}
          </div>

          {!isHiringManager && <div style={product ? { display: 'grid', gap: 14, marginTop: 18 } : { marginTop: 18 }}>
            {recommendationField}
            <Field
              id="scorecard-comments"
              label="Supporting comments (optional)"
              multiline
              minRows={3}
              value={comments}
              disabled={saving}
              onChange={(event) => setComments(event.target.value)}
              helperText="Examples and context that explain the ratings."
            />
          </div>}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              marginTop: 20,
              paddingTop: 18,
              borderTop: `1px solid ${tokens.border}`,
            }}
          >
            <Button type="submit" variant="contained" disabled={saving}>
              Save scorecard
            </Button>
            <span style={{ fontSize: 12.5, color: tokens.textMuted }}>
              {saved
                ? `Last saved ${formatDate(saved.savedAt)}`
                : 'Not saved yet'}
            </span>
          </div>
        </form>
      </div>
  );
}
