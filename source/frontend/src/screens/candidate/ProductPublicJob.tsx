import { useEffect, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Button from '@mui/material/Button';
import { ApiError } from '../../api/client';
import { jobsApi } from '../../api/jobs';
import type { PublicJobResponse } from '../../api/types';
import { CandidateShell } from '../../components/AppShell';
import { Callout } from '../../components/Callout';
import { tokens } from '../../theme';

function requestMessage(error: unknown) {
  return error instanceof Error ? error.message : 'The job could not be loaded. Try again.';
}

export function ProductPublicJob() {
  const { slug } = useParams<{ slug: string }>();
  const [job, setJob] = useState<PublicJobResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    if (!slug) {
      setError(new ApiError(404, { code: 'JOB_NOT_FOUND', message: 'Public job was not found.' }));
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    jobsApi.getPublicJob(slug).then((result) => {
      if (active) setJob(result);
    }).catch((cause: unknown) => {
      if (active) { setJob(null); setError(cause); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [slug, reloadKey]);

  if (loading) {
    return <CandidateShell breadcrumb="Job description"><p role="status">Loading job…</p></CandidateShell>;
  }
  if (error || !job) {
    const unavailable = error instanceof ApiError && error.status === 404;
    return (
      <CandidateShell breadcrumb="Job description">
        <div style={{ maxWidth: 720 }}>
          <Callout variant="error" role="alert" title={unavailable ? 'This job link is unavailable' : 'Could not load this job'}>
            {unavailable ? 'This job is not published or the link is no longer available.' : requestMessage(error)}
          </Callout>
          {!unavailable ? <Button sx={{ mt: 2 }} variant="outlined" onClick={() => setReloadKey((current) => current + 1)}>Try again</Button> : null}
          <p style={{ marginTop: 20 }}><RouterLink to="/">Return to miniTA</RouterLink></p>
        </div>
      </CandidateShell>
    );
  }

  const closed = job.status === 'Closed';
  return (
    <CandidateShell breadcrumb="Job description">
      <article style={{ maxWidth: 720 }}>
        <h1 style={{ margin: 0, fontSize: 30, fontWeight: 600, letterSpacing: '-0.02em' }}>{job.title}</h1>
        <p style={{ margin: '8px 0 20px', fontSize: 14.5, color: tokens.textSecondary }}>
          {job.department} · {job.employmentType} · {job.location}
        </p>

        {closed ? (
          <div style={{ marginBottom: 20 }}>
            <Callout variant="warning" role="status" title="This job is closed">
              Applications are no longer accepted for this role. The description stays online for reference.
            </Callout>
          </div>
        ) : null}

        <section aria-labelledby="public-job-description" style={{ marginBottom: 24 }}>
          <h2 id="public-job-description" style={{ margin: '0 0 8px', fontSize: 17, fontWeight: 600 }}>About the role</h2>
          <p style={{ margin: 0, fontSize: 15, lineHeight: 1.7, color: tokens.textSecondary, whiteSpace: 'pre-wrap' }}>{job.description}</p>
        </section>

        {job.screeningQuestions.length > 0 ? (
          <section aria-labelledby="public-screening-questions" style={{ marginBottom: 24 }}>
            <h2 id="public-screening-questions" style={{ margin: '0 0 8px', fontSize: 17, fontWeight: 600 }}>Application questions</h2>
            <ol style={{ margin: 0, paddingLeft: 22, fontSize: 15, lineHeight: 1.75, color: tokens.textSecondary }}>
              {job.screeningQuestions.slice().sort((left, right) => left.displayOrder - right.displayOrder).map((question) => (
                <li key={question.id}>{question.prompt}{question.isRequired ? <span style={{ color: tokens.textMuted }}> (Required)</span> : null}</li>
              ))}
            </ol>
          </section>
        ) : null}

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, paddingTop: 18, borderTop: `1px solid ${tokens.border}` }}>
          {closed ? (
            <Button variant="contained" disabled>Applications closed</Button>
          ) : (
            <Button variant="contained" disabled>Applications unavailable</Button>
          )}
          <span style={{ fontSize: 13, color: tokens.textSecondary }}>{closed ? 'This role is no longer accepting applications.' : 'Application submission is not available yet.'}</span>
        </div>
      </article>
    </CandidateShell>
  );
}

/** Gate direct application URLs; the product application form is delivered separately in PR-16. */
export function ProductPublicApplication() {
  const { slug } = useParams<{ slug: string }>();
  const [job, setJob] = useState<PublicJobResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let active = true;
    if (!slug) {
      setError(new ApiError(404, { code: 'JOB_NOT_FOUND', message: 'Public job was not found.' }));
      setLoading(false);
      return;
    }
    jobsApi.getPublicJob(slug).then((result) => {
      if (active) setJob(result);
    }).catch((cause: unknown) => {
      if (active) setError(cause);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [slug]);

  if (loading) return <CandidateShell breadcrumb="Application"><p role="status">Checking job availability…</p></CandidateShell>;
  if (error || !job || job.status === 'Closed') {
    const closed = job?.status === 'Closed';
    const unavailable = error instanceof ApiError && error.status === 404;
    return (
      <CandidateShell breadcrumb="Application">
        <Callout variant={closed ? 'warning' : 'error'} role={closed ? 'status' : 'alert'} title={closed ? 'Applications are closed' : 'This job link is unavailable'}>
          {closed ? 'This job is no longer accepting applications.' : unavailable ? 'This job is not published or the application link is invalid.' : requestMessage(error)}
        </Callout>
        <p style={{ marginTop: 20 }}><RouterLink to={slug ? `/public/jobs/${encodeURIComponent(slug)}` : '/'}>Return to job description</RouterLink></p>
      </CandidateShell>
    );
  }

  return (
    <CandidateShell breadcrumb="Application">
      <Callout variant="info" role="status" title="Application submission is not available yet">
        This job is published, but online application submission will be available in a later release.
      </Callout>
      <p style={{ marginTop: 20 }}><RouterLink to={`/public/jobs/${encodeURIComponent(job.slug)}`}>Return to job description</RouterLink></p>
    </CandidateShell>
  );
}
