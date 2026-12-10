import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link as RouterLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import IconButton from '@mui/material/IconButton';
import CloseIcon from '@mui/icons-material/Close';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import { applicationsApi } from '../../api/applications';
import { ApiError } from '../../api/client';
import type { ApplicationSubmissionResponse, PublicJobResponse } from '../../api/types';
import { CandidateShell } from '../../components/AppShell';
import { Callout } from '../../components/Callout';
import { Field } from '../../components/FormField';
import { PageHeader } from '../../components/PageHeader';
import { tokens } from '../../theme';

const MAX_CV_BYTES = 5_000_000;
const MAX_ANSWER_LENGTH = 10_000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9][0-9 .()-]*$/;

interface CandidateFormValues {
  fullName: string;
  email: string;
  phone: string;
  answers: Record<string, string>;
  consent: boolean;
}

interface RequestError {
  code: string;
  message: string;
}

const emptyForm: CandidateFormValues = { fullName: '', email: '', phone: '', answers: {}, consent: false };

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'The request could not be completed. Try again.';
}

export function ProductApplicationForm() {
  const { slug } = useParams<{ slug: string }>();
  const { key } = useLocation();
  return <ApplicationFormVisit key={`${key}:${slug ?? ''}`} slug={slug} />;
}

function ApplicationFormVisit({ slug }: { slug: string | undefined }) {
  const navigate = useNavigate();
  const [job, setJob] = useState<PublicJobResponse | null>(null);
  const [loadedSlug, setLoadedSlug] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<RequestError | null>(null);
  const [form, setForm] = useState<CandidateFormValues>(emptyForm);
  const [cv, setCv] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [requestError, setRequestError] = useState<RequestError | null>(null);
  const [duplicateMessage, setDuplicateMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [privacyNoticeOpen, setPrivacyNoticeOpen] = useState(false);
  const [errorFocusVersion, setErrorFocusVersion] = useState(0);
  const pendingSubmission = useRef<symbol | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const requestErrorRef = useRef<HTMLDivElement>(null);
  const duplicateErrorRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => () => {
    // Invalidate this visit's response handlers while allowing the POST to finish.
    pendingSubmission.current = null;
  }, []);

  useEffect(() => {
    let active = true;
    if (!slug) {
      setLoadError({ code: 'JOB_NOT_FOUND', message: 'A public job slug is required.' });
      setLoadedSlug('');
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadedSlug(null);
    setJob(null);
    setLoadError(null);
    setRequestError(null);
    setForm(emptyForm);
    setCv(null);
    setFileError(null);
    setServerErrors({});
    setDuplicateMessage(null);

    applicationsApi.getPublicJob(slug).then((result) => {
      if (!active) return;
      setJob({
        ...result,
        screeningQuestions: [...result.screeningQuestions].sort((left, right) => left.displayOrder - right.displayOrder),
      });
      setForm({ ...emptyForm, answers: Object.fromEntries(result.screeningQuestions.map((question) => [question.id, ''])) });
    }).catch((cause: unknown) => {
      if (!active) return;
      setLoadError({
        code: cause instanceof ApiError ? cause.code : 'REQUEST_FAILED',
        message: getErrorMessage(cause),
      });
    }).finally(() => {
      if (active) {
        setLoadedSlug(slug);
        setLoading(false);
      }
    });
    return () => { active = false; };
  }, [slug]);

  const questions = job?.screeningQuestions ?? [];
  const localErrors = useMemo(() => {
    const name = !form.fullName.trim()
      ? 'Enter your full name.'
      : form.fullName.length > 255
        ? 'Full name must be 255 characters or fewer.'
        : undefined;
    const email = !form.email.trim()
      ? 'Enter your email address.'
      : form.email.length > 255 || !EMAIL_PATTERN.test(form.email.trim())
        ? 'Enter a valid email address (255 characters or fewer).'
        : undefined;
    const digits = (form.phone.match(/\d/g) ?? []).length;
    const phone = !PHONE_PATTERN.test(form.phone.trim()) || digits < 7 || form.phone.length > 64
      ? 'Enter a valid phone number with at least 7 digits (64 characters or fewer).'
      : undefined;
    const answers = questions.map((question) => {
      const answer = form.answers[question.id] ?? '';
      if (question.isRequired && !answer.trim()) return 'This question is required.';
      if (answer.length > MAX_ANSWER_LENGTH) return 'Answer must be 10,000 characters or fewer.';
      return undefined;
    });
    const file = fileError ?? (cv ? undefined : 'Attach one PDF CV.');
    const consent = form.consent ? undefined : 'Confirm the privacy consent before submitting.';
    return { fullName: name, email, phone, answers, cv: file, consent };
  }, [cv, fileError, form, questions]);

  const mappedServerKeys = useMemo(() => new Set([
    'fullName', 'email', 'phone', 'consent', 'cv', 'answers',
    ...questions.map((question) => `answers.${question.id}`),
  ]), [questions]);
  const unmappedServerErrors = Object.entries(serverErrors).filter(([key]) => !mappedServerKeys.has(key));
  const summaryMessages = attempted ? [...new Set([
    localErrors.fullName,
    localErrors.email,
    localErrors.phone,
    ...localErrors.answers,
    localErrors.cv,
    localErrors.consent,
    ...Object.values(serverErrors),
  ].filter((message): message is string => Boolean(message)))] : [];

  useEffect(() => {
    if (!errorFocusVersion) return;
    const frame = window.requestAnimationFrame(() => {
      const target = errorSummaryRef.current ?? requestErrorRef.current ?? duplicateErrorRef.current;
      target?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [errorFocusVersion]);

  const clearServerError = (key: string) => {
    setServerErrors((current) => {
      const next = { ...current };
      delete next[key];
      if (key.startsWith('answers.')) delete next.answers;
      return next;
    });
    setRequestError(null);
    setDuplicateMessage(null);
  };

  const updateForm = (patch: Partial<CandidateFormValues>, clearedKeys: string[]) => {
    setForm((current) => ({ ...current, ...patch }));
    clearedKeys.forEach(clearServerError);
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.currentTarget.files;
    if (!files?.length) return;
    clearServerError('cv');
    if (files.length !== 1) {
      setCv(null);
      setFileError('Select exactly one PDF file.');
      event.currentTarget.value = '';
      return;
    }
    const selected = files[0];
    if (selected.type !== 'application/pdf' && !selected.name.toLowerCase().endsWith('.pdf')) {
      setCv(null);
      setFileError('That file is not a PDF. Attach one PDF file.');
      event.currentTarget.value = '';
      return;
    }
    if (selected.size > MAX_CV_BYTES) {
      setCv(null);
      setFileError('That file exceeds the 5,000,000-byte limit. Choose a smaller PDF.');
      event.currentTarget.value = '';
      return;
    }
    setCv(selected);
    setFileError(null);
  };

  const clearCv = () => {
    setCv(null);
    setFileError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    clearServerError('cv');
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pendingSubmission.current) return;
    setAttempted(true);
    setServerErrors({});
    setRequestError(null);
    setDuplicateMessage(null);
    const clientHasErrors = Boolean(
      localErrors.fullName || localErrors.email || localErrors.phone ||
      localErrors.answers.some(Boolean) || localErrors.cv || localErrors.consent,
    );
    if (clientHasErrors) {
      setErrorFocusVersion((current) => current + 1);
      return;
    }
    if (!job || !slug || !cv || job.status !== 'Published') return;

    const submission = Symbol();
    pendingSubmission.current = submission;
    setSubmitting(true);
    try {
      const result = await applicationsApi.submit(slug, {
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        consent: form.consent,
        answers: questions.map((question) => ({
          questionId: question.id,
          answer: (form.answers[question.id] ?? '').trim(),
        })),
        cv,
      });
      if (pendingSubmission.current !== submission) return;
      const receipt: Omit<ApplicationSubmissionResponse, 'applicationId'> = {
        referenceCode: result.referenceCode,
        emailDeliveryStatus: result.emailDeliveryStatus,
      };
      navigate('/candidate/application-submitted', { state: { submissionReceipt: receipt } });
    } catch (cause) {
      if (pendingSubmission.current !== submission) return;
      if (cause instanceof ApiError) {
        if (cause.code === 'DUPLICATE_ACTIVE_APPLICATION') {
          setDuplicateMessage(cause.message);
        } else if (cause.code === 'JOB_CLOSED') {
          setJob((current) => current ? { ...current, status: 'Closed' } : current);
          setRequestError({ code: cause.code, message: cause.message });
        } else if (cause.code === 'JOB_NOT_FOUND' || cause.code === 'JOB_NOT_ACCEPTING_APPLICATIONS') {
          setRequestError({ code: cause.code, message: cause.message });
        } else {
          setRequestError({ code: cause.code, message: cause.message });
        }
        setServerErrors(cause.fieldErrors);
        if (cause.code === 'INVALID_PDF' || cause.fieldErrors.cv) {
          setCv(null);
          setFileError(cause.fieldErrors.cv ?? cause.message);
          if (fileInputRef.current) fileInputRef.current.value = '';
        }
      } else {
        setRequestError({ code: 'REQUEST_FAILED', message: getErrorMessage(cause) });
      }
      setAttempted(true);
      setErrorFocusVersion((current) => current + 1);
    } finally {
      if (pendingSubmission.current === submission) {
        pendingSubmission.current = null;
        setSubmitting(false);
      }
    }
  };

  if (loading || loadedSlug !== slug) {
    return <CandidateShell breadcrumb="Application"><p role="status">Loading job and application form…</p></CandidateShell>;
  }

  if (!job) {
    return (
      <CandidateShell breadcrumb="Application">
        <div style={{ maxWidth: 720 }}>
          <PageHeader title="Application unavailable" description="This public job could not be loaded." />
          <Callout variant="error" role="alert" title={loadError?.code === 'JOB_NOT_FOUND' ? 'Job not found' : 'Could not load job'}>
            {loadError?.message ?? 'The public job is unavailable. Try again from its public link.'}
          </Callout>
        </div>
      </CandidateShell>
    );
  }

  const blockedByRequest = requestError?.code === 'JOB_NOT_FOUND' || requestError?.code === 'JOB_CLOSED' || requestError?.code === 'JOB_NOT_ACCEPTING_APPLICATIONS';
  if (job.status !== 'Published' || blockedByRequest) {
    const closed = job.status === 'Closed' || requestError?.code === 'JOB_CLOSED' || requestError?.code === 'JOB_NOT_ACCEPTING_APPLICATIONS';
    return (
      <CandidateShell breadcrumb="Application">
        <div style={{ maxWidth: 720 }}>
          <PageHeader title={job.title} description={`${job.department} · ${job.employmentType} · ${job.location}`} />
          <Callout variant={closed ? 'warning' : 'error'} role={closed ? 'status' : 'alert'} title={closed ? 'Applications are closed' : 'This job is not available'}>
            {requestError?.message ?? (closed ? 'This job is closed and no longer accepts applications.' : 'Applications are only available for published jobs.')}
          </Callout>
          <p style={{ marginTop: 20 }}><RouterLink to={`/public/jobs/${encodeURIComponent(job.slug)}`}>Return to the public job</RouterLink></p>
        </div>
      </CandidateShell>
    );
  }

  const errorForQuestion = (questionId: string, index: number) =>
    (attempted && localErrors.answers[index]) || serverErrors[`answers.${questionId}`] || serverErrors.answers;
  const fullNameError = (attempted && localErrors.fullName) || serverErrors.fullName;
  const emailError = (attempted && localErrors.email) || serverErrors.email;
  const phoneError = (attempted && localErrors.phone) || serverErrors.phone;
  const cvError = fileError || (attempted && localErrors.cv) || serverErrors.cv;
  const consentError = (attempted && localErrors.consent) || serverErrors.consent;

  return (
    <CandidateShell breadcrumb="Application">
      <div style={{ maxWidth: 720 }}>
        <PageHeader
          title={job.title}
          description={`${job.department} · ${job.employmentType} · ${job.location}`}
        />
        <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: '6px 16px', marginBottom: 8 }}>
          <RouterLink to={`/public/jobs/${encodeURIComponent(job.slug)}`} style={{ fontSize: 14 }}>Read the full job description</RouterLink>
          <span style={{ fontSize: 13.5, color: tokens.textSecondary }}>About 6 minutes. You can review everything before submitting.</span>
        </div>

        {requestError ? <div ref={requestErrorRef} tabIndex={-1} style={{ marginTop: 20, outline: 'none' }}><Callout variant="error" role="alert" title={requestError.code === 'CV_STORAGE_UNAVAILABLE' ? 'CV upload failed' : 'Application could not be submitted'}>{requestError.message}</Callout></div> : null}
        {duplicateMessage ? <div ref={duplicateErrorRef} tabIndex={-1} style={{ marginTop: 20, outline: 'none' }}><Callout variant="error" role="alert" title="You already applied to this job">{duplicateMessage}</Callout></div> : null}
        {attempted && summaryMessages.length > 0 ? (
          <div id="application-error-summary" ref={errorSummaryRef} tabIndex={-1} style={{ outline: 'none', marginTop: 20 }}>
            <Callout variant="error" role="alert" title={`Fix ${summaryMessages.length} ${summaryMessages.length === 1 ? 'field' : 'fields'} before submitting`}>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                {summaryMessages.map((message, index) => <li key={`${message}-${index}`}>{message}</li>)}
                {unmappedServerErrors.map(([key, message]) => <li key={key}>{key}: {message}</li>)}
              </ul>
            </Callout>
          </div>
        ) : null}
        {requestError?.code === 'NETWORK_ERROR' ? <p role="status" style={{ color: tokens.textSecondary }}>The submission outcome could not be confirmed. We have not retried it automatically.</p> : null}

        <Box component="form" noValidate onSubmit={(event) => void submit(event)} sx={{ marginTop: '28px' }} aria-busy={submitting}>
          <h2 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 600 }}>Contact details</h2>
          <p style={{ margin: '0 0 16px', fontSize: 14, color: tokens.textSecondary }}>We use these details to contact you about this application.</p>
          <div style={{ display: 'grid', gap: 16 }}>
            <Field id="application-full-name" label="Full name" required autoComplete="name" value={form.fullName} disabled={submitting} inputProps={{ maxLength: 255 }} onChange={(event) => updateForm({ fullName: event.target.value }, ['fullName'])} error={Boolean(fullNameError)} helperText={fullNameError ?? 'As it appears on your CV.'} />
            <Field id="application-email" label="Email address" type="email" required autoComplete="email" value={form.email} disabled={submitting} inputProps={{ maxLength: 255 }} onChange={(event) => updateForm({ email: event.target.value }, ['email'])} error={Boolean(emailError)} helperText={emailError ?? 'Your status link is sent here.'} />
            <Field id="application-phone" label="Phone number" type="tel" required autoComplete="tel" value={form.phone} disabled={submitting} inputProps={{ maxLength: 64 }} onChange={(event) => updateForm({ phone: event.target.value }, ['phone'])} error={Boolean(phoneError)} helperText={phoneError ?? 'Include the country code.'} />
          </div>

          <h2 style={{ margin: '32px 0 4px', fontSize: 17, fontWeight: 600 }}>Screening questions</h2>
          <p style={{ margin: '0 0 16px', fontSize: 14, color: tokens.textSecondary }}>Answer the required questions. Optional questions may be left blank.</p>
          <div style={{ display: 'grid', gap: 16 }}>
            {questions.map((question, index) => {
              const answerError = errorForQuestion(question.id, index);
              return <Field
                key={question.id}
                id={`application-answer-${question.id}`}
                label={`${index + 1}. ${question.prompt}${question.isRequired ? '' : ' (Optional)'}`}
                required={question.isRequired}
                multiline
                minRows={3}
                value={form.answers[question.id] ?? ''}
                disabled={submitting}
                inputProps={{ maxLength: MAX_ANSWER_LENGTH }}
                onChange={(event) => updateForm({ answers: { ...form.answers, [question.id]: event.target.value } }, [`answers.${question.id}`, 'answers'])}
                error={Boolean(answerError)}
                helperText={answerError ?? `Maximum ${MAX_ANSWER_LENGTH.toLocaleString()} characters.`}
              />;
            })}
          </div>

          <h2 style={{ margin: '32px 0 4px', fontSize: 17, fontWeight: 600 }}>CV / resume</h2>
          <p style={{ margin: '0 0 16px', fontSize: 14, color: tokens.textSecondary }}>One PDF with selectable text, up to 5,000,000 bytes.</p>
          {cv ? <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', background: tokens.surface, border: `1px solid ${tokens.border}`, borderRadius: 8 }}>
            <DescriptionOutlinedIcon sx={{ fontSize: 20, color: tokens.textSecondary }} />
            <span style={{ fontSize: 14.5, flex: 1 }}>{cv.name}</span>
            <IconButton size="small" aria-label={`Remove ${cv.name}`} disabled={submitting} onClick={clearCv}><CloseIcon sx={{ fontSize: 17 }} /></IconButton>
          </div> : null}
          <div style={{ marginTop: cv ? 12 : 0 }}>
            <label htmlFor="application-cv" style={{ display: 'block', fontSize: 14, fontWeight: 500, marginBottom: 6 }}>
              Upload CV (PDF)<span aria-hidden style={{ color: tokens.danger, marginLeft: 2 }}>*</span>
            </label>
            <input ref={fileInputRef} id="application-cv" name="cv" type="file" multiple accept=".pdf,application/pdf" disabled={submitting} onChange={handleFileChange} aria-required="true" aria-invalid={Boolean(cvError)} aria-describedby="application-cv-helper" className="file-input" />
            <p id="application-cv-helper" role={cvError ? 'alert' : undefined} style={{ margin: '6px 0 0', fontSize: 13, color: cvError ? tokens.danger : tokens.textMuted }}>
              {cvError ?? 'Upload one PDF CV. The server checks that it is readable and contains selectable text.'}
            </p>
          </div>

          <div style={{ marginTop: 24 }}>
            <FormControlLabel
              control={<Checkbox checked={form.consent} disabled={submitting} onChange={(event) => updateForm({ consent: event.target.checked }, ['consent'])} inputProps={{ 'aria-describedby': 'application-consent-helper' }} />}
              label={<span style={{ fontSize: 14.5 }}>I consent to my data being processed for this application.</span>}
              sx={{ alignItems: 'flex-start', marginLeft: '0px' }}
            />
            <div id="application-consent-helper" style={{ marginLeft: 0 }}>
              {consentError ? <span role="alert" style={{ fontSize: 13, color: tokens.danger }}>{consentError}</span> : (
                <button type="button" disabled={submitting} onClick={() => setPrivacyNoticeOpen((open) => !open)} aria-expanded={privacyNoticeOpen} style={{ border: 'none', background: 'none', padding: 0, marginLeft: 0, fontSize: 13, color: tokens.link, textDecoration: 'underline', textUnderlineOffset: 3, cursor: submitting ? 'default' : 'pointer' }}>
                  {privacyNoticeOpen ? 'Hide the privacy notice' : 'Read the privacy notice'}
                </button>
              )}
            </div>
            {privacyNoticeOpen ? <div style={{ marginTop: 12, padding: '12px 14px', border: `1px solid ${tokens.border}`, borderRadius: 8, background: tokens.surfaceSunken, fontSize: 13.5, lineHeight: 1.6, color: tokens.textSecondary }}>
              Your answers, CV and contact details are stored for this hiring process and are visible only to the recruiter and assigned hiring managers. Your CV is never publicly accessible.
            </div> : null}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginTop: 32 }}>
            <Button type="submit" variant="contained" size="large" sx={{ minWidth: 200 }} disabled={submitting}>{submitting ? 'Submitting…' : 'Submit application'}</Button>
            <RouterLink to={`/public/jobs/${encodeURIComponent(job.slug)}`} style={{ fontSize: 14 }}>Back to the job</RouterLink>
          </div>
        </Box>
      </div>
    </CandidateShell>
  );
}
