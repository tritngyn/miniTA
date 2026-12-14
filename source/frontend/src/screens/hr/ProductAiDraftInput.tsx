import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import { ApiError } from '../../api/client';
import { jobsApi } from '../../api/jobs';
import type { JobResponse } from '../../api/types';
import { useAuth } from '../../auth/AuthProvider';
import { HrShell } from '../../components/AppShell';
import { Callout } from '../../components/Callout';
import { Field } from '../../components/FormField';
import { PageHeader } from '../../components/PageHeader';
import { Surface } from '../../components/Surface';

export function ProductAiDraftInput({ jobId }: { jobId: string }) {
  const { csrfToken, refreshSession } = useAuth();
  const navigate = useNavigate();
  const request = useRef<AbortController | null>(null);
  const [job, setJob] = useState<JobResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [error, setError] = useState('');
  const rubricPath = `/jobs/${encodeURIComponent(jobId)}/rubric`;

  useEffect(() => {
    let active = true;
    void jobsApi.get(jobId).then((result) => {
      if (active) {
        setJob(result);
        setDescription(result.description);
      }
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : 'Could not load the job.');
    }).finally(() => { if (active) setLoading(false); });
    return () => {
      active = false;
      request.current?.abort();
    };
  }, [jobId]);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || job?.status !== 'Draft' || !csrfToken) return;
    const jd = description.trim();
    if (!jd || jd.length > 15_000) {
      setValidationError('Enter a job description between 1 and 15,000 characters.');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    setValidationError('');
    try {
      const draft = await jobsApi.generateRubricDraft(jobId, jd, csrfToken, controller.signal);
      if (!controller.signal.aborted) {
        navigate(`${rubricPath}/ai/review`, { state: { jobId, criteria: draft.criteria } });
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : 'Could not generate a draft. Try again.');
        if (cause instanceof ApiError && cause.status === 401) void refreshSession();
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <HrShell breadcrumb={job ? `Job postings / ${job.title} / AI rubric draft` : 'Job postings / AI rubric draft'}>
      <PageHeader title="Draft a rubric with the AI assistant"
        description="Generate evaluation criteria and weights from the job description." />
      {loading ? <p role="status">Loading job…</p> : null}
      {error ? <Callout variant="error" role="alert" title="Could not generate an AI draft">{error}</Callout> : null}
      {job && job.status !== 'Draft' ? <Callout variant="info">Only Draft jobs can generate an AI rubric.</Callout> : null}
      {job?.status === 'Draft' ? (
        <Box component="form" noValidate onSubmit={(event) => void generate(event)} sx={{ maxWidth: 760, mt: 2 }}>
          <Surface padding="20px">
            <Field id="ai-job-description" label="Job description" required multiline minRows={8}
              value={description} disabled={busy} inputProps={{ maxLength: 15_000 }}
              onChange={(event) => { setDescription(event.target.value); setValidationError(''); }}
              error={Boolean(validationError)} helperText={validationError || 'Gemini receives this job description and rubric instructions.'} />
            <Button type="submit" variant="contained" disabled={busy || !csrfToken} sx={{ mt: 2 }}>
              {busy ? 'Generating draft…' : 'Generate draft'}
            </Button>
          </Surface>
        </Box>
      ) : null}
      <Button component={RouterLink} to={rubricPath} sx={{ mt: 2 }}>Open the manual editor</Button>
    </HrShell>
  );
}
