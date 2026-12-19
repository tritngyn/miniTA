import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import { API_MODE } from '../../api/config';
import { jobsApi } from '../../api/jobs';
import type { AiRubricPreview, JobResponse, RubricCriterionInput } from '../../api/types';
import { HrShell } from '../../components/AppShell';
import { Callout } from '../../components/Callout';
import { Field } from '../../components/FormField';
import { PageHeader } from '../../components/PageHeader';
import { Surface } from '../../components/Surface';
import { ProductRubricBuilder } from './ProductRubricBuilder';

const MOCK_AI_DRAFT = {
  criteria: [
    { name: 'JavaScript', criterionType: 'required_skill', weight: '70' },
    { name: 'Frontend experience', criterionType: 'experience', weight: '30', minMonths: 36 },
  ],
};
const TIMEOUT_MS = 10_000;

function readCriteria(value: unknown): RubricCriterionInput[] | null {
  const criteria = (value as { criteria?: unknown } | null)?.criteria;
  if (!Array.isArray(criteria) || criteria.length === 0) return null;

  const draft: RubricCriterionInput[] = [];
  for (const criterion of criteria as unknown[]) {
    if (typeof criterion !== 'object' || criterion === null) return null;
    const { name, criterionType, weight, minMonths } = criterion as Record<string, unknown>;
    if (typeof name !== 'string' || !name.trim() || typeof weight !== 'string' ||
        !/^\d+(?:\.\d{1,2})?$/.test(weight) || Number(weight) <= 0 || Number(weight) > 100) return null;
    if (criterionType === 'experience') {
      if (typeof minMonths !== 'number' || !Number.isSafeInteger(minMonths) || minMonths < 1) return null;
      draft.push({ name, criterionType, weight, minMonths });
    } else if (criterionType === 'required_skill' || criterionType === 'preferred_skill') {
      draft.push({ name, criterionType, weight });
    } else {
      return null;
    }
  }
  return draft;
}

export function ProductAiDraftInput() {
  const { jobId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const scenario = searchParams.get('state');
  const rubricPath = `/jobs/${encodeURIComponent(jobId ?? '')}/rubric`;
  const [job, setJob] = useState<JobResponse | null>(null);
  const [jd, setJd] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [generating, setGenerating] = useState(false);
  const timer = useRef<number | null>(null);
  const canGenerate = API_MODE === 'mock' && job?.status === 'Draft';

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    void jobsApi.get(jobId).then((result) => {
      if (!active) return;
      setJob(result);
      setJd(result.description);
    }).catch((error: unknown) => {
      if (active) setLoadError(error instanceof Error ? error.message : 'The job description could not be loaded.');
    });
    return () => { active = false; };
  }, [jobId]);

  useLayoutEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  const jdError = attempted && !jd.trim() ? 'Enter a job description before generating a draft.' : undefined;

  const generate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canGenerate || !jobId || timer.current !== null) return;
    setAttempted(true);
    setGenerationError(null);
    if (!jd.trim()) return;
    setGenerating(true);

    timer.current = window.setTimeout(() => {
      timer.current = null;
      setGenerating(false);
      if (scenario === 'timeout') {
        setGenerationError('The assistant did not respond (timeout after 10 seconds).');
        return;
      }
      const response: unknown = scenario === 'invalid' ? { criteria: 'Invalid mock response' } : MOCK_AI_DRAFT;
      const criteria = readCriteria(response);
      if (!criteria) {
        setGenerationError('The AI response did not match the required rubric format.');
        return;
      }
      navigate(`${rubricPath}/ai/review`, { state: { jobId, criteria } });
    }, scenario === 'timeout' ? TIMEOUT_MS : 500);
  };

  return (
    <HrShell breadcrumb={job ? `Job postings / ${job.title} / AI rubric draft` : 'Job postings / AI rubric draft'}>
      <PageHeader title="Draft a rubric with the AI assistant" description={job?.title} />
      <Box component="form" noValidate onSubmit={generate} aria-busy={generating} sx={{ maxWidth: 760 }}>
        <Surface padding="20px">
          {loadError ? <Callout variant="error" role="alert" title="Could not load the job">{loadError}</Callout> : null}
          {generationError ? <Callout variant="error" role="alert" title={generationError}>Create the rubric manually or try again.</Callout> : null}
          {job && job.status !== 'Draft' ? <Callout variant="info">Rubrics are read-only after publication or closure.</Callout> : null}
          {!job && !loadError ? <p role="status">Loading job description…</p> : null}
          {job ? (
            <Box sx={{ mt: 2 }}>
              <Field id="ai-jd-input" label="Job description" required multiline minRows={10} value={jd}
                disabled={!canGenerate || generating} onChange={(event) => setJd(event.target.value)}
                error={Boolean(jdError)} helperText={jdError} />
            </Box>
          ) : null}
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mt: 2 }}>
            {canGenerate ? <Button type="submit" variant="contained" disabled={generating}>{generating ? 'Generating draft…' : 'Generate draft'}</Button> : null}
            {jobId ? <Button variant="outlined" component={RouterLink} to={rubricPath}>{job && job.status !== 'Draft' ? 'View rubric' : 'Create manually'}</Button> : null}
          </Box>
        </Surface>
      </Box>
    </HrShell>
  );
}

export function ProductAiRubricReview() {
  const { jobId } = useParams();
  const { key, state } = useLocation();
  const preview = state as AiRubricPreview | null;
  if (jobId && preview?.jobId === jobId) {
    if (API_MODE === 'real' && preview.baseline !== undefined && Array.isArray(preview.criteria) && preview.criteria.length > 0) {
      return (
        <ProductRubricBuilder key={key} aiCriteria={preview.criteria} aiManualReviewItems={preview.manualReviewItems}
          previewBaseline={preview.baseline} />
      );
    }

    if (API_MODE === 'mock') {
      const criteria = readCriteria(state);
      if (criteria) return <ProductRubricBuilder key={key} aiCriteria={criteria} />;
    }
  }

  const rubricPath = `/jobs/${encodeURIComponent(jobId ?? '')}/rubric`;
  return (
    <HrShell breadcrumb="Job postings / AI rubric draft">
      <PageHeader title="Review AI rubric draft" />
      <Callout variant="info">Generate a draft for this job before opening the review.</Callout>
      {jobId ? <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mt: 2 }}>
        {API_MODE === 'mock' ? (
          <Button variant="contained" component={RouterLink} to={`${rubricPath}/ai`}>Open AI draft</Button>
        ) : null}
        <Button variant={API_MODE === 'real' ? 'contained' : 'outlined'} component={RouterLink} to={rubricPath}>
          {API_MODE === 'real' ? 'Back to rubric' : 'Create manually'}
        </Button>
      </Box> : null}
    </HrShell>
  );
}
