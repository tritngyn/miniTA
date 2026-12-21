import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import { ApiError } from '../../api/client';
import { API_MODE } from '../../api/config';
import { jobsApi } from '../../api/jobs';
import type {
  AiManualReviewItem,
  AiRubricContextResponse,
  AiRubricCriterion,
  AiRubricPreview,
  AiSourceSection,
  CriterionType,
  JobResponse,
  RubricCriterionInput,
  RubricResponse,
  ScreeningQuestionInput,
  StaffUser,
} from '../../api/types';
import { useAuth } from '../../auth/AuthProvider';
import { Callout } from '../../components/Callout';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field } from '../../components/FormField';
import { HrShell } from '../../components/AppShell';
import { PageHeader, Section } from '../../components/PageHeader';
import { Surface } from '../../components/Surface';
import { JobStatusBadge } from '../../components/StatusBadge';
import { formatDate } from '../../data/store';
import { useScreenSearchParams } from '../../routing';
import { tokens } from '../../theme';

interface CriterionDraft {
  id?: string;
  name: string;
  criterionType: CriterionType;
  weight: string;
  minMonths: string;
  aliases: string;
  sourceQuote?: string | null;
  sourceSection?: AiSourceSection | null;
}

interface QuestionDraft {
  id?: string;
  prompt: string;
  isRequired: boolean;
  displayOrder?: number;
}

interface RubricEditorDraft {
  criteria: CriterionDraft[];
  rubricDirty: boolean;
  baseline: AiRubricPreview['baseline'];
  questions?: QuestionDraft[];
  aiContext: AiRubricContextResponse | null;
  requiredQualifications: string;
  preferredQualifications: string;
  responsibilities: string;
}

// Keep the original editor state across navigation to and from AI review in this session.
const rubricEditorDrafts = new WeakMap<StaffUser, Map<string, RubricEditorDraft>>();

const CRITERION_TYPE_LABELS: Record<CriterionType, string> = {
  required_skill: 'Required skill',
  preferred_skill: 'Preferred skill',
  experience: 'Experience',
};

const newCriterion = (): CriterionDraft => ({
  name: '',
  criterionType: 'required_skill',
  weight: '',
  minMonths: '',
  aliases: '',
});
const parseAliases = (value: string): string[] =>
  value
    .split(',')
    .map((alias) => alias.trim())
    .filter(Boolean);
const toCents = (value: string): number | null => {
  const normalized = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const numeric = Number(normalized);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return Math.round(numeric * 100);
};
const messageFor = (error: unknown) =>
  error instanceof Error ? error.message : 'The request could not be completed. Try again.';

function mapCriteriaToDraft(source: (RubricCriterionInput | RubricResponse['criteria'][number] | AiRubricCriterion)[]): CriterionDraft[] {
  return source.map((criterion) => ({
    id: 'id' in criterion && typeof criterion.id === 'string' ? criterion.id : undefined,
    name: criterion.name,
    criterionType: criterion.criterionType,
    weight: String(criterion.weight),
    minMonths: criterion.minMonths == null ? '' : String(criterion.minMonths),
    aliases: (criterion.aliases ?? []).join(', '),
    sourceQuote: 'sourceQuote' in criterion ? criterion.sourceQuote : undefined,
    sourceSection: 'sourceSection' in criterion ? criterion.sourceSection : undefined,
  }));
}

function RubricCriteriaTable({ rubric, label }: { rubric: RubricResponse; label: string }) {
  return (
    <TableContainer sx={{ background: tokens.surface, border: `1px solid ${tokens.border}`, borderRadius: '10px' }}>
      <Table size="small" aria-label={label}>
        <TableHead>
          <TableRow>
            <TableCell>Criterion</TableCell>
            <TableCell>Type</TableCell>
            <TableCell align="right">Weight</TableCell>
            <TableCell align="right">Min months</TableCell>
            <TableCell>Aliases</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rubric.criteria.map((criterion) => (
            <TableRow key={criterion.id}>
              <TableCell sx={{ fontWeight: 500 }}>{criterion.name}</TableCell>
              <TableCell>{CRITERION_TYPE_LABELS[criterion.criterionType]}</TableCell>
              <TableCell align="right" className="tabular">{criterion.weight}%</TableCell>
              <TableCell align="right" className="tabular">{criterion.minMonths ?? '—'}</TableCell>
              <TableCell>{criterion.aliases?.join(', ') || '—'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function ActiveRubricSummary({ rubric }: { rubric: RubricResponse }) {
  return (
    <Section
      title={`Active applied rubric (v${rubric.versionNumber})`}
      description={
        rubric.approvedAt
          ? `Approved ${formatDate(rubric.approvedAt)}. Incoming applications are evaluated against this version until a new version is approved.`
          : 'Currently applied to incoming applications.'
      }
      id="active-rubric-summary"
    >
      <RubricCriteriaTable rubric={rubric} label={`Active rubric version ${rubric.versionNumber}`} />
    </Section>
  );
}

function RubricVersionHistory({ versions }: { versions: RubricResponse[] }) {
  return (
    <Section title="Version history" id="rubric-version-history">
      <Surface>
        {versions.map((rubric) => (
          <Box component="details" key={rubric.id} sx={{ '& + &': { mt: 1.5 } }}>
            <Box component="summary" sx={{ cursor: 'pointer', py: 0.5, fontWeight: 600 }}>
              {`v${rubric.versionNumber}`}
              {rubric.approvedAt ? (
                <Box component="time" dateTime={rubric.approvedAt} sx={{ ml: 1.5, color: tokens.textSecondary, fontWeight: 400 }}>
                  Approved {formatDate(rubric.approvedAt)}
                </Box>
              ) : null}
            </Box>
            <Box sx={{ mt: 1 }}>
              <RubricCriteriaTable rubric={rubric} label={`Archived rubric version ${rubric.versionNumber}`} />
            </Box>
          </Box>
        ))}
      </Surface>
    </Section>
  );
}

export function ProductRubricBuilder({
  aiCriteria,
  previewBaseline,
  aiManualReviewItems,
  openAiOnLoad = false,
}: {
  aiCriteria?: (RubricCriterionInput | AiRubricCriterion)[];
  previewBaseline?: AiRubricPreview['baseline'];
  aiManualReviewItems?: AiManualReviewItem[];
  openAiOnLoad?: boolean;
} = {}) {
  const navigate = useNavigate();
  const [searchParams] = useScreenSearchParams();
  const jobId = searchParams.get('job');
  const validationScenario = searchParams.get('state') === 'error';
  const { user, csrfToken, refreshSession } = useAuth();
  const [originalEditorDraft] = useState(() => (
    user && jobId && !aiCriteria ? rubricEditorDrafts.get(user)?.get(jobId) : undefined
  ));
  const restoredEditorDraft = useRef(originalEditorDraft);
  const [job, setJob] = useState<JobResponse | null>(null);
  const [criteria, setCriteria] = useState<CriterionDraft[]>([]);
  const [questions, setQuestions] = useState<QuestionDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [startingDraft, setStartingDraft] = useState(false);
  const [savingRubric, setSavingRubric] = useState(false);
  const [discardingDraft, setDiscardingDraft] = useState(false);
  const [savingQuestions, setSavingQuestions] = useState(false);
  const [approving, setApproving] = useState(false);
  const [generatingDraft, setGeneratingDraft] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [aiPanelOpen, setAiPanelOpen] = useState(openAiOnLoad || Boolean(originalEditorDraft));
  const [loadingAiContext, setLoadingAiContext] = useState(false);
  const [aiContextMeta, setAiContextMeta] = useState<AiRubricContextResponse | null>(originalEditorDraft?.aiContext ?? null);
  const [aiRequiredText, setAiRequiredText] = useState(originalEditorDraft?.requiredQualifications ?? '');
  const [aiPreferredText, setAiPreferredText] = useState(originalEditorDraft?.preferredQualifications ?? '');
  const [aiResponsibilitiesText, setAiResponsibilitiesText] = useState(originalEditorDraft?.responsibilities ?? '');
  const [rubricDirty, setRubricDirty] = useState(false);
  const [conflictStale, setConflictStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [approveDialogOpen, setApproveDialogOpen] = useState(false);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const rubricSaveLock = useRef(false);
  const questionsSaveLock = useRef(false);
  const approvalLock = useRef(false);
  const draftRequest = useRef<AbortController | null>(null);

  const hydrateJob = useCallback((result: JobResponse, previewCriteria?: (RubricCriterionInput | AiRubricCriterion)[]) => {
    setJob(result);
    const canUsePreview =
      Boolean(previewCriteria) &&
      (result.status === 'Draft' || (result.status === 'Published' && Boolean(result.draftRubric)));
    const source = canUsePreview
      ? previewCriteria!
      : result.status === 'Published' && result.draftRubric
        ? result.draftRubric.criteria
        : result.rubric?.criteria ?? [];
    setRubricDirty(Boolean(canUsePreview));
    setCriteria(mapCriteriaToDraft(source));
    setQuestions(
      result.screeningQuestions.map((question) => ({
        id: question.id,
        prompt: question.prompt,
        isRequired: question.isRequired,
        displayOrder: question.displayOrder,
      })),
    );
  }, []);

  const clearEditorDraft = useCallback(() => {
    restoredEditorDraft.current = undefined;
    if (user && jobId) rubricEditorDrafts.get(user)?.delete(jobId);
  }, [user, jobId]);

  const reloadJob = useCallback(async () => {
    if (!jobId) return;
    setLoading(true);
    setError(null);
    setConflictStale(false);
    setFieldErrors({});
    try {
      if (previewBaseline !== undefined) {
        clearEditorDraft();
        navigate(`/jobs/${encodeURIComponent(jobId)}/rubric`, { replace: true });
        return;
      }
      const result = await jobsApi.get(jobId);
      clearEditorDraft();
      hydrateJob(result);
    } catch (cause) {
      setError(messageFor(cause));
    } finally {
      setLoading(false);
    }
  }, [jobId, hydrateJob, clearEditorDraft, previewBaseline, navigate]);

  useEffect(() => {
    let active = true;
    setGeneratingDraft(false);
    setDraftError(null);
    setConflictStale(false);
    if (!jobId) {
      setError('A job ID is required to edit a rubric.');
      setLoading(false);
      return;
    }
    jobsApi
      .get(jobId)
      .then((result) => {
        if (!active) return;
        hydrateJob(result, aiCriteria);
        const editorDraft = restoredEditorDraft.current;
        if (result.status === 'Draft' && editorDraft?.questions) {
          setQuestions(editorDraft.questions);
        }
        if (!aiCriteria && editorDraft?.rubricDirty &&
            (result.status === 'Draft' || (result.status === 'Published' && result.draftRubric))) {
          setCriteria(editorDraft.criteria);
          setRubricDirty(true);
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(messageFor(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      draftRequest.current?.abort();
      draftRequest.current = null;
    };
  }, [jobId, aiCriteria, hydrateJob]);

  const totalCents = useMemo(
    () => criteria.reduce((sum, criterion) => sum + (toCents(criterion.weight) ?? 0), 0),
    [criteria],
  );
  const totalWeight = (totalCents / 100).toFixed(2).replace(/\.00$/, '');
  const weightErrors = criteria.map((criterion) =>
    toCents(criterion.weight) === null
      ? 'Enter a positive weight with up to two decimal places.'
      : undefined,
  );
  const nameErrors = criteria.map((criterion) =>
    criterion.name.trim() ? undefined : 'Enter a criterion description.',
  );
  const experienceErrors = criteria.map((criterion) =>
    criterion.criterionType !== 'experience' ||
    (/^\d+$/.test(criterion.minMonths) && Number(criterion.minMonths) > 0)
      ? undefined
      : 'Enter experience in months (a positive whole number).',
  );
  const aliasErrors = criteria.map((criterion) => {
    const aliases = parseAliases(criterion.aliases);
    return aliases.length > 12 || aliases.some((alias) => [...alias].length > 100)
      ? 'Enter up to 12 aliases, each 100 characters or fewer.'
      : undefined;
  });
  const criteriaValid =
    criteria.length > 0 &&
    weightErrors.every((value) => !value) &&
    nameErrors.every((value) => !value) &&
    experienceErrors.every((value) => !value) &&
    aliasErrors.every((value) => !value);
  const totalValid = totalCents === 10000;

  const isDraftJob = job?.status === 'Draft';
  const isPublishedJob = job?.status === 'Published';
  const isClosedJob = job?.status === 'Closed';
  const publishedDraft = isPublishedJob ? job?.draftRubric ?? null : null;
  const editingPublishedDraft = Boolean(isPublishedJob && publishedDraft);
  const canEditCriteria = Boolean(isDraftJob || editingPublishedDraft);
  const questionsReadOnly = !isDraftJob;
  const approved = Boolean(isDraftJob && job?.rubric?.status === 'Approved');
  const rubricBusy =
    startingDraft || savingRubric || approving || discardingDraft || generatingDraft;
  const savedDraft = isDraftJob ? job?.rubric : publishedDraft;
  const activeRubric = job?.rubric?.status === 'Approved' ? job.rubric : null;
  const canApproveRubric =
    canEditCriteria &&
    savedDraft?.status === 'Draft' &&
    !rubricDirty &&
    !conflictStale &&
    criteriaValid &&
    totalValid &&
    Boolean(csrfToken) &&
    !rubricBusy &&
    !savingQuestions;

  const loadedJobId = job?.id;
  useEffect(() => {
    if (API_MODE !== 'real' || !loadedJobId || !canEditCriteria || !aiPanelOpen || originalEditorDraft) return;

    const controller = new AbortController();
    setLoadingAiContext(true);
    setDraftError(null);
    void jobsApi.getAiRubricContext(loadedJobId, controller.signal).then((context) => {
      if (controller.signal.aborted) return;
      setAiContextMeta(context);
      setAiRequiredText(context.requiredQualifications);
      setAiPreferredText(context.preferredQualifications);
      setAiResponsibilitiesText(context.responsibilities);
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      setDraftError(messageFor(cause));
      if (cause instanceof ApiError && cause.status === 401) void refreshSession();
    }).finally(() => {
      if (!controller.signal.aborted) setLoadingAiContext(false);
    });
    return () => controller.abort();
  }, [aiPanelOpen, canEditCriteria, loadedJobId, originalEditorDraft, refreshSession]);

  const startPublishedDraft = async () => {
    if (!job || !isPublishedJob || !csrfToken || rubricBusy) return;
    setStartingDraft(true);
    setError(null);
    setNotice(null);
    setConflictStale(false);
    try {
      const updated = await jobsApi.startRubricDraft(job.id, csrfToken);
      hydrateJob(updated);
      setNotice(
        updated.draftRubric
          ? `Draft v${updated.draftRubric.versionNumber} created from v${updated.rubric?.versionNumber ?? 1}. New applications keep using v${updated.rubric?.versionNumber ?? 1} until you approve.`
          : 'Draft ready for editing.',
      );
    } catch (cause) {
      setError(messageFor(cause));
      if (cause instanceof ApiError && cause.status === 401) void refreshSession();
    } finally {
      setStartingDraft(false);
    }
  };

  const generateDraft = async () => {
    if (
      !job ||
      !canEditCriteria ||
      !csrfToken ||
      draftRequest.current ||
      rubricSaveLock.current ||
      questionsSaveLock.current ||
      approvalLock.current
    ) {
      return;
    }
    if (!aiRequiredText.trim() && !aiPreferredText.trim()) {
      setDraftError('Enter or select at least one Required or Preferred qualification passage before generating an AI draft.');
      return;
    }
    const controller = new AbortController();
    draftRequest.current = controller;
    setGeneratingDraft(true);
    setDraftError(null);
    try {
      const preview = await jobsApi.generateRubricDraft(job.id, csrfToken, controller.signal, {
        requiredQualifications: aiRequiredText.trim() || null,
        preferredQualifications: aiPreferredText.trim() || null,
        responsibilities: aiResponsibilitiesText.trim() || null,
      });
      if (!controller.signal.aborted) {
        const previous = restoredEditorDraft.current;
        const baseline = previous?.rubricDirty
          ? previous.baseline
          : savedDraft ? { id: savedDraft.id, revision: savedDraft.revision } : null;
        if (user && jobId) {
          const questionsChanged = questions.length !== job.screeningQuestions.length ||
            questions.some((question, index) => {
              const saved = job.screeningQuestions[index];
              return question.id !== saved.id || question.prompt !== saved.prompt || question.isRequired !== saved.isRequired;
            });
          const drafts = rubricEditorDrafts.get(user) ?? new Map<string, RubricEditorDraft>();
          drafts.set(jobId, {
            criteria,
            rubricDirty,
            baseline,
            questions: questionsChanged ? questions : undefined,
            aiContext: aiContextMeta,
            requiredQualifications: aiRequiredText,
            preferredQualifications: aiPreferredText,
            responsibilities: aiResponsibilitiesText,
          });
          rubricEditorDrafts.set(user, drafts);
        }
        navigate(`/jobs/${encodeURIComponent(job.id)}/rubric/ai/review`, {
          state: {
            jobId: job.id,
            baseline,
            criteria: preview.criteria,
            manualReviewItems: preview.manualReviewItems ?? [],
          } satisfies AiRubricPreview,
        });
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        setDraftError(messageFor(cause));
        if (cause instanceof ApiError && cause.status === 401) void refreshSession();
      }
    } finally {
      if (draftRequest.current === controller) {
        draftRequest.current = null;
        setGeneratingDraft(false);
      }
    }
  };

  const updateCriterion = (index: number, patch: Partial<CriterionDraft>) => {
    setCriteria((current) =>
      current.map((criterion, itemIndex) =>
        itemIndex === index ? { ...criterion, ...patch } : criterion,
      ),
    );
    setRubricDirty(true);
    setNotice(null);
  };

  const saveRubric = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!rubricDirty || conflictStale || rubricBusy || rubricSaveLock.current ||
        questionsSaveLock.current || approvalLock.current || draftRequest.current) return;
    setError(null);
    setNotice(null);
    setFieldErrors({});
    setConflictStale(false);
    if (!job || !canEditCriteria) return;

    const editorDraft = restoredEditorDraft.current;
    const baseline = editorDraft?.rubricDirty ? editorDraft.baseline : previewBaseline;
    if (baseline !== undefined &&
        (baseline?.id !== savedDraft?.id || baseline?.revision !== savedDraft?.revision)) {
      setConflictStale(true);
      setError('The saved rubric has changed. Copy any edits you want to keep before reloading the latest version.');
      return;
    }

    const nextErrors: Record<string, string> = {};
    if (criteria.length === 0) nextErrors.criteria = 'Add at least one criterion.';
    criteria.forEach((criterion, index) => {
      const aliasError = aliasErrors[index];
      if (aliasError) nextErrors['aliases-' + index] = aliasError;
      if (!criterion.name.trim()) nextErrors[`name-${index}`] = 'Enter a criterion description.';
      if (toCents(criterion.weight) === null)
        nextErrors[`weight-${index}`] = 'Enter a positive weight with up to two decimal places.';
      if (
        criterion.criterionType === 'experience' &&
        (!/^\d+$/.test(criterion.minMonths) || Number(criterion.minMonths) < 1)
      ) {
        nextErrors[`months-${index}`] = 'Enter experience in months (a positive whole number).';
      }
    });
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    if (!csrfToken) {
      setError('Your session is missing its CSRF token. Sign in again before saving.');
      return;
    }

    const body: RubricCriterionInput[] = criteria.map((criterion, index) => ({
      ...(criterion.id ? { id: criterion.id } : {}),
      name: criterion.name.trim(),
      criterionType: criterion.criterionType,
      weight: criterion.weight.trim(),
      aliases: parseAliases(criterion.aliases),
      ...(criterion.criterionType === 'experience'
        ? { minMonths: Number(criterion.minMonths) }
        : {}),
      displayOrder: index + 1,
    }));

    rubricSaveLock.current = true;
    setSavingRubric(true);
    try {
      const updated = editingPublishedDraft && publishedDraft
        ? await jobsApi.updateRubricDraft(
            job.id,
            { expectedRevision: publishedDraft.revision, expectedRubricId: publishedDraft.id, criteria: body },
            csrfToken,
          )
        : await jobsApi.updateRubric(
            job.id,
            {
              criteria: body,
              ...(job.rubric ? { expectedRevision: job.rubric.revision } : {}),
            },
            csrfToken,
          );
      clearEditorDraft();
      if (aiCriteria && API_MODE === 'real') {
        navigate(`/jobs/${encodeURIComponent(job.id)}/rubric`, { replace: true });
        return;
      }
      hydrateJob(updated);
      setRubricDirty(false);
      setNotice(
        editingPublishedDraft && updated.draftRubric
          ? `Draft v${updated.draftRubric.versionNumber} saved (revision ${updated.draftRubric.revision}). Approve and apply when weights total 100%.`
          : approved
            ? 'Rubric changes saved. Approval is required again before this rubric can be used.'
            : 'Rubric draft saved. Approve it explicitly when the weights total exactly 100%.',
      );
    } catch (cause) {
      setError(messageFor(cause));
      if (cause instanceof ApiError) {
        setFieldErrors(cause.fieldErrors);
        if (cause.status === 409 && cause.code === 'RUBRIC_REVISION_CONFLICT') {
          setConflictStale(true);
        }
        if (cause.status === 401) void refreshSession();
      }
    } finally {
      rubricSaveLock.current = false;
      setSavingRubric(false);
    }
  };

  const approveRubric = async () => {
    if (
      !job ||
      !csrfToken ||
      !canApproveRubric ||
      !savedDraft ||
      rubricSaveLock.current ||
      questionsSaveLock.current ||
      approvalLock.current ||
      draftRequest.current
    ) {
      return;
    }
    approvalLock.current = true;
    setApproving(true);
    setError(null);
    setNotice(null);
    setConflictStale(false);
    try {
      const expected = { expectedRevision: savedDraft.revision, expectedRubricId: savedDraft.id };
      const updated = editingPublishedDraft
        ? await jobsApi.approveRubricDraft(
            job.id,
            expected,
            csrfToken,
          )
        : await jobsApi.approveRubric(job.id, expected, csrfToken);
      setApproveDialogOpen(false);
      hydrateJob(updated);
      setNotice(
        editingPublishedDraft
          ? `Rubric v${updated.rubric?.versionNumber ?? 1} approved and applied. New applications will use v${updated.rubric?.versionNumber ?? 1}; existing applications keep their original rubric version.`
          : updated.rubric?.status === 'Approved'
            ? 'Rubric approved.'
            : 'The server did not confirm rubric approval.',
      );
    } catch (cause) {
      setApproveDialogOpen(false);
      setError(messageFor(cause));
      if (cause instanceof ApiError) {
        setFieldErrors(cause.fieldErrors);
        if (cause.status === 409 && cause.code === 'RUBRIC_REVISION_CONFLICT') {
          setConflictStale(true);
        }
        if (cause.status === 401) void refreshSession();
      }
    } finally {
      approvalLock.current = false;
      setApproving(false);
    }
  };

  const discardPublishedDraft = async () => {
    if (!job || !editingPublishedDraft || !publishedDraft || !csrfToken || rubricBusy) return;
    setDiscardingDraft(true);
    setError(null);
    setNotice(null);
    setConflictStale(false);
    try {
      const updated = await jobsApi.discardRubricDraft(
        job.id,
        { expectedRevision: publishedDraft.revision, expectedRubricId: publishedDraft.id },
        csrfToken,
      );
      clearEditorDraft();
      setDiscardDialogOpen(false);
      hydrateJob(updated);
      setNotice(
        `Draft v${publishedDraft.versionNumber} discarded. Active rubric v${updated.rubric?.versionNumber ?? 1} remains in use.`,
      );
    } catch (cause) {
      setDiscardDialogOpen(false);
      setError(messageFor(cause));
      if (cause instanceof ApiError) {
        if (cause.status === 409 && cause.code === 'RUBRIC_REVISION_CONFLICT') {
          setConflictStale(true);
        }
        if (cause.status === 401) void refreshSession();
      }
    } finally {
      setDiscardingDraft(false);
    }
  };

  const saveQuestions = async () => {
    if (questionsSaveLock.current || draftRequest.current) return;
    if (!job || questionsReadOnly) return;
    const blankIndex = questions.findIndex((question) => !question.prompt.trim());
    if (blankIndex >= 0) {
      setFieldErrors({ [`question-${blankIndex}`]: 'Enter a screening question.' });
      return;
    }
    if (!csrfToken) {
      setError('Your session is missing its CSRF token. Sign in again before saving.');
      return;
    }
    questionsSaveLock.current = true;
    setSavingQuestions(true);
    setError(null);
    setNotice(null);
    setFieldErrors({});
    const body: ScreeningQuestionInput[] = questions.map((question, index) => ({
      ...(question.id ? { id: question.id } : {}),
      prompt: question.prompt.trim(),
      isRequired: question.isRequired,
      displayOrder: index + 1,
    }));
    try {
      const updated = await jobsApi.update(job.id, { screeningQuestions: body }, csrfToken);
      setJob((current) =>
        current
          ? {
              ...current,
              screeningQuestions: updated.screeningQuestions,
              updatedAt: updated.updatedAt,
            }
          : current,
      );
      setQuestions(
        updated.screeningQuestions.map((question) => ({
          id: question.id,
          prompt: question.prompt,
          isRequired: question.isRequired,
          displayOrder: question.displayOrder,
        })),
      );
      setNotice('Screening questions saved.');
    } catch (cause) {
      setError(messageFor(cause));
      if (cause instanceof ApiError) setFieldErrors(cause.fieldErrors);
    } finally {
      questionsSaveLock.current = false;
      setSavingQuestions(false);
    }
  };

  if (loading) {
    return (
      <HrShell breadcrumb="Job postings">
        <p role="status">Loading rubric…</p>
      </HrShell>
    );
  }
  if (error && !job) {
    return (
      <HrShell breadcrumb="Job postings">
        <Callout variant="error" role="alert" title="Could not load rubric">
          {error}
        </Callout>
      </HrShell>
    );
  }
  if (!job) {
    return (
      <HrShell breadcrumb="Job postings">
        <Callout variant="error" role="alert" title="Rubric unavailable">
          Job details were not returned.
        </Callout>
      </HrShell>
    );
  }

  return (
    <HrShell
      breadcrumb={
        <span>
          <RouterLink to="/jobs">Job postings</RouterLink> /{' '}
          <RouterLink to={`/jobs/${encodeURIComponent(job.id)}`}>{job.title}</RouterLink> / Rubric
        </span>
      }
    >
      <PageHeader
        title={
          aiCriteria
            ? 'Review AI rubric draft'
            : editingPublishedDraft && publishedDraft
              ? `Edit rubric draft (v${publishedDraft.versionNumber})`
              : 'Evaluation rubric'
        }
        description={
          aiCriteria
            ? 'Review and edit the suggested criteria before saving them to the job.'
            : isPublishedJob
              ? 'Edit a draft version of this published job’s rubric without interrupting the live public link.'
              : 'Define job-specific evaluation criteria, weights and candidate screening questions.'
        }
        actions={
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            <Button component={RouterLink} to={`/jobs/${encodeURIComponent(job.id)}`}>
              Back to job
            </Button>
          </Box>
        }
      />

      <Section title="Rubric versions" id="rubric-versions">
        <Surface>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'start' }}>
            <Box sx={{ flex: '1 1 215px' }}>
              <JobStatusBadge status={job.status} />
              <p style={{ margin: '8px 0 4px', fontWeight: 600 }}>
                {activeRubric ? `Approved v${activeRubric.versionNumber}` : 'No approved rubric'}
              </p>
              <p style={{ margin: 0, color: tokens.textSecondary, fontSize: 13 }}>
                {isPublishedJob && activeRubric
                  ? 'Active for new applications. Earlier applications keep their original version.'
                  : isClosedJob
                    ? 'Rubrics are read-only after job closure.'
                    : activeRubric
                      ? 'Ready for publishing. Saving new criteria will require approval again.'
                      : 'Approval is required before you can publish this job.'}
              </p>
            </Box>
            <Box sx={{ flex: '1 1 215px' }}>
              <p role="status" style={{ margin: '0 0 4px', fontWeight: 600 }}>
                {rubricDirty
                  ? 'Unsaved changes'
                  : savedDraft?.status === 'Draft'
                    ? savedDraft.criteria.length > 0
                      ? `Draft v${savedDraft.versionNumber} saved`
                      : 'Empty draft'
                    : 'No draft in progress'}
              </p>
              <p style={{ margin: '0 0 8px', color: tokens.textSecondary, fontSize: 13 }}>
                {conflictStale
                  ? 'Reload the latest rubric before making a decision.'
                  : rubricDirty
                  ? 'Save your criteria before approval.'
                  : savedDraft?.status === 'Draft' && savedDraft.criteria.length > 0
                    ? `Revision ${savedDraft.revision}. ${criteriaValid && totalValid ? 'Ready for approval.' : 'Review criteria and weights before approval.'}`
                    : isPublishedJob
                      ? 'Start a new draft to prepare changes for future applications.'
                      : isDraftJob && !activeRubric
                        ? 'Add criteria and save a draft to get started.'
                        : null}
              </p>
              {isPublishedJob && !publishedDraft ? (
                <Button variant="contained" size="small" disabled={rubricBusy || !csrfToken} onClick={() => void startPublishedDraft()}>
                  {startingDraft ? 'Creating draft…' : 'Create rubric draft'}
                </Button>
              ) : null}
              {publishedDraft ? (
                <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                  <Button href="#manual-rubric-criteria-heading" size="small">Continue editing</Button>
                  <Button size="small" color="error" disabled={rubricBusy || conflictStale || !csrfToken} onClick={() => setDiscardDialogOpen(true)}>
                    {discardingDraft ? 'Discarding…' : 'Discard draft'}
                  </Button>
                </Box>
              ) : null}
            </Box>
          </Box>
        </Surface>
      </Section>

      {job.rubricHistory?.length ? <RubricVersionHistory versions={job.rubricHistory} /> : null}

      {API_MODE === 'real' && canEditCriteria && !aiCriteria ? (
        <Box sx={{ mb: 2 }}>
          <Button
            type="button"
            variant="outlined"
            aria-expanded={aiPanelOpen}
            disabled={rubricBusy || savingQuestions || loadingAiContext || !csrfToken}
            onClick={() => setAiPanelOpen((open) => !open)}
          >
            {aiPanelOpen ? 'Hide AI scoring context' : 'Draft with AI assistant'}
          </Button>
          {aiPanelOpen ? (
            <Box sx={{ mt: 2 }}>
              <Surface>
                <h2 style={{ margin: '0 0 6px', fontSize: 17, fontWeight: 600 }}>Confirm scoring requirements for AI</h2>
                <p style={{ margin: '0 0 14px', fontSize: 13.5, color: tokens.textSecondary }}>
                  Only the Required and Preferred passages below are used to propose rubric criteria. Company overview, benefits, and application instructions stay on the public posting and are excluded from scoring.
                </p>
                {loadingAiContext ? <p role="status">Extracting scoring sections from job description…</p> : (
                  <div style={{ display: 'grid', gap: 14 }}>
                    {aiContextMeta?.sourceMode === 'manual_required' ? (
                      <Alert severity="warning">
                        {aiContextMeta.warnings[0] ?? 'Standard requirements headings were not detected. Review and trim the passages below to include only scoring requirements.'}
                      </Alert>
                    ) : null}
                    {aiContextMeta?.sourceMode === 'extracted' ? (
                      <Alert severity="info">
                        Extracted requirements from the saved job description.
                        {aiContextMeta.excludedHeadings.length
                          ? ` Excluded non-scoring sections: ${aiContextMeta.excludedHeadings.join(', ')}.`
                          : ''}
                      </Alert>
                    ) : null}
                    {aiContextMeta?.sourceMode === 'structured' ? (
                      <Alert severity="success">
                        Using saved structured scoring requirements for this job.
                      </Alert>
                    ) : null}
                    <Field
                      id="ai-context-required"
                      label="Required qualifications"
                      multiline
                      minRows={4}
                      value={aiRequiredText}
                      disabled={generatingDraft}
                      onChange={(event) => setAiRequiredText(event.target.value)}
                      helperText="Used for required_skill and explicit-duration experience criteria."
                    />
                    <Field
                      id="ai-context-preferred"
                      label="Preferred qualifications"
                      multiline
                      minRows={3}
                      value={aiPreferredText}
                      disabled={generatingDraft}
                      onChange={(event) => setAiPreferredText(event.target.value)}
                      helperText="Used for preferred_skill criteria."
                    />
                    <Field
                      id="ai-context-responsibilities"
                      label="Responsibilities (context only)"
                      multiline
                      minRows={3}
                      value={aiResponsibilitiesText}
                      disabled={generatingDraft}
                      onChange={(event) => setAiResponsibilitiesText(event.target.value)}
                      helperText="Used only to clarify requirements; tools learned during an internship are not turned into mandatory criteria."
                    />
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      <Button
                        type="button"
                        variant="contained"
                        aria-busy={generatingDraft}
                        disabled={generatingDraft || !csrfToken}
                        onClick={() => void generateDraft()}
                      >
                        {generatingDraft ? 'Generating draft…' : 'Generate AI draft'}
                      </Button>
                      <Button
                        type="button"
                        variant="text"
                        disabled={generatingDraft}
                        onClick={() => setAiPanelOpen(false)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </Surface>
            </Box>
          ) : null}
        </Box>
      ) : null}

      {error ? (
        <div style={{ marginBottom: 16 }}>
          <Callout
            variant="error"
            role="alert"
            title={conflictStale ? 'Rubric draft changed in another session' : 'Could not save changes'}
            action={
              conflictStale ? (
                <Button variant="outlined" size="small" onClick={() => void reloadJob()}>
                  Reload latest
                </Button>
              ) : undefined
            }
          >
            {error}
          </Callout>
        </div>
      ) : null}
      {draftError ? (
        <div style={{ marginBottom: 16 }}>
          <Callout
            variant="error"
            role="alert"
            title="Could not generate an AI draft"
            action={
              <Button variant="outlined" size="small" href="#manual-rubric-criteria-heading">Create manually</Button>
            }
          >
            {draftError}
          </Callout>
        </div>
      ) : null}
      {notice ? (
        <div style={{ marginBottom: 16 }}>
          <Callout variant="success" role="status">
            {notice}
          </Callout>
        </div>
      ) : null}
      {validationScenario ? (
        <Alert severity="error" role="alert" sx={{ mb: 2 }}>
          Correct invalid weights and make the total exactly 100% before approval.
        </Alert>
      ) : null}
      {isPublishedJob && job.rubric ? <ActiveRubricSummary rubric={job.rubric} /> : null}

      {canEditCriteria || isClosedJob || !isPublishedJob ? (
        <Section
          title={
            editingPublishedDraft && publishedDraft
              ? `Draft v${publishedDraft.versionNumber} criteria`
              : 'Evaluation criteria'
          }
          description="Every criterion has a positive percentage weight. Weights must total exactly 100% before approval."
          id="manual-rubric-criteria"
        >
          <Surface>
            <Box component="form" noValidate onSubmit={(event) => void saveRubric(event)} aria-busy={savingRubric}>
              {criteria.length === 0 ? (
                <p style={{ marginTop: 0, color: tokens.textSecondary }}>
                  No criteria yet. Add a criterion to start this job’s rubric.
                </p>
              ) : null}
              <div style={{ display: 'grid', gap: 16 }}>
                {criteria.map((criterion, index) => (
                  <Box
                    key={criterion.id ?? `new-${index}`}
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: {
                        xs: '1fr 1fr',
                        md: 'minmax(220px, 1.5fr) minmax(180px, 1fr) 130px 140px 44px',
                      },
                      gap: 1.5,
                      alignItems: 'start',
                      pb: 1.75,
                      borderBottom: `1px solid ${tokens.border}`,
                    }}
                  >
                    <Field
                      id={`criterion-description-${index}`}
                      label="Criterion description"
                      required
                      value={criterion.name}
                      disabled={!canEditCriteria || rubricBusy}
                      onChange={(event) => updateCriterion(index, { name: event.target.value })}
                      error={Boolean(fieldErrors[`name-${index}`] || fieldErrors[`criteria.${index}`])}
                      helperText={fieldErrors[`name-${index}`] ?? fieldErrors[`criteria.${index}`]}
                    />
                    <Field
                      id={`criterion-type-${index}`}
                      select
                      label="Criterion type"
                      value={criterion.criterionType}
                      disabled={!canEditCriteria || rubricBusy}
                      onChange={(event) =>
                        updateCriterion(index, { criterionType: event.target.value as CriterionType })
                      }
                    >
                      <MenuItem value="required_skill">Required skill</MenuItem>
                      <MenuItem value="preferred_skill">Preferred skill</MenuItem>
                      <MenuItem value="experience">Experience</MenuItem>
                    </Field>
                    <Field
                      id={`criterion-weight-${index}`}
                      label="Weight (%)"
                      required
                      value={criterion.weight}
                      disabled={!canEditCriteria || rubricBusy}
                      inputProps={{ inputMode: 'decimal' }}
                      onChange={(event) => updateCriterion(index, { weight: event.target.value })}
                      error={Boolean(fieldErrors[`weight-${index}`] || weightErrors[index])}
                      helperText={fieldErrors[`weight-${index}`] ?? weightErrors[index] ?? 'Positive'}
                    />
                    {criterion.criterionType === 'experience' ? (
                      <Field
                        id={`criterion-months-${index}`}
                        label="Minimum months"
                        required
                        value={criterion.minMonths}
                        disabled={!canEditCriteria || rubricBusy}
                        inputProps={{ inputMode: 'numeric' }}
                        onChange={(event) => updateCriterion(index, { minMonths: event.target.value })}
                        error={Boolean(fieldErrors[`months-${index}`] || experienceErrors[index])}
                        helperText={
                          fieldErrors[`months-${index}`] ?? experienceErrors[index] ?? 'Whole number'
                        }
                      />
                    ) : (
                      <div />
                    )}
                    {canEditCriteria ? (
                      <IconButton
                        aria-label={`Remove criterion ${index + 1}`}
                        disabled={rubricBusy}
                        onClick={() => {
                          setCriteria((current) => current.filter((_, itemIndex) => itemIndex !== index));
                          setRubricDirty(true);
                          setNotice(null);
                        }}
                      >
                        <DeleteOutlineIcon />
                      </IconButton>
                    ) : null}
                    <Box sx={{ gridColumn: { xs: '1 / -1', md: '1 / 3' } }}>
                      <Field
                        id={'criterion-aliases-' + index}
                        label="Matching aliases"
                        value={criterion.aliases}
                        disabled={!canEditCriteria || rubricBusy}
                        onChange={(event) => updateCriterion(index, { aliases: event.target.value })}
                        error={Boolean(fieldErrors['aliases-' + index] || aliasErrors[index])}
                        helperText={
                          fieldErrors['aliases-' + index] ??
                          aliasErrors[index] ??
                          'Separate alternate names with commas.'
                        }
                      />
                    </Box>
                    {criterion.sourceQuote ? (
                    <Box
                      sx={{
                        gridColumn: '1 / -1',
                        padding: '8px 12px',
                        borderRadius: '8px',
                        background: tokens.surfaceSunken,
                        fontSize: 13,
                        color: tokens.textSecondary,
                      }}
                    >
                      <strong>
                        Source ({criterion.sourceSection === 'preferred' ? 'Preferred' : 'Required'}):
                      </strong>{' '}
                      “{criterion.sourceQuote}”
                    </Box>
                    ) : null}
                  </Box>
                ))}
              </div>
              {fieldErrors.criteria ? (
                <p role="alert" style={{ color: tokens.danger }}>
                  {fieldErrors.criteria}
                </p>
              ) : null}
              <div
                aria-live="polite"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  marginTop: 16,
                  color: totalValid ? tokens.success : tokens.danger,
                }}
              >
                <strong>Total weight: {totalWeight}%</strong>
                <span>
                  {totalValid
                    ? 'Weights total exactly 100%.'
                    : 'Adjust the criteria weights so the total equals exactly 100%.'}
                </span>
              </div>
              {canEditCriteria ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 18 }}>
                  <Button
                    type="button"
                    variant="outlined"
                    startIcon={<AddIcon />}
                    disabled={rubricBusy}
                    onClick={() => {
                      setCriteria((current) => [...current, newCriterion()]);
                      setRubricDirty(true);
                      setNotice(null);
                    }}
                  >
                    Add criterion
                  </Button>
                  <Button type="submit" variant="contained" disabled={rubricBusy || savingQuestions || !criteriaValid || !rubricDirty || conflictStale}>
                    {savingRubric ? 'Saving…' : 'Save rubric draft'}
                  </Button>
                  {editingPublishedDraft && publishedDraft ? (
                    <>
                      <Button
                        type="button"
                        variant="outlined"
                        onClick={() => setApproveDialogOpen(true)}
                        disabled={!canApproveRubric}
                      >
                        {approving ? 'Approving…' : `Approve & apply v${publishedDraft.versionNumber}`}
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant="outlined"
                      onClick={() => void approveRubric()}
                      disabled={!canApproveRubric}
                    >
                      {approving ? 'Approving…' : approved ? 'Approved' : 'Approve rubric'}
                    </Button>
                  )}
                </div>
              ) : null}
              {rubricDirty && canEditCriteria ? (
                <p role="status" style={{ color: tokens.textSecondary, fontSize: 13 }}>
                  Save your rubric changes before approval.
                </p>
              ) : null}
            </Box>
          </Surface>
        </Section>
      ) : null}

      {!aiCriteria ? (
        <Section
          title="Candidate screening questions"
          description="These questions are job application fields, separate from rubric scoring criteria."
          id="screening-questions"
        >
          <Surface>
            {questions.length === 0 ? (
              <p style={{ marginTop: 0, color: tokens.textSecondary }}>
                No screening questions added.
              </p>
            ) : null}
            <div style={{ display: 'grid', gap: 16 }}>
              {questions.map((question, index) => (
                <Box
                  key={question.id ?? `question-${index}`}
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr auto', md: '1fr auto auto' },
                    gap: 1.5,
                    alignItems: 'start',
                  }}
                >
                  <Field
                    id={`screening-question-${index}`}
                    label={`Question ${index + 1}`}
                    required
                    multiline
                    minRows={2}
                    value={question.prompt}
                    disabled={questionsReadOnly || savingQuestions || generatingDraft}
                    onChange={(event) =>
                      setQuestions((current) =>
                        current.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, prompt: event.target.value } : item,
                        ),
                      )
                    }
                    error={Boolean(fieldErrors[`question-${index}`])}
                    helperText={fieldErrors[`question-${index}`]}
                  />
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={question.isRequired}
                        disabled={questionsReadOnly || savingQuestions || generatingDraft}
                        onChange={(event) =>
                          setQuestions((current) =>
                            current.map((item, itemIndex) =>
                              itemIndex === index
                                ? { ...item, isRequired: event.target.checked }
                                : item,
                            ),
                          )
                        }
                      />
                    }
                    label="Required"
                  />
                  {!questionsReadOnly ? (
                    <IconButton
                      aria-label={`Remove question ${index + 1}`}
                      disabled={savingQuestions || generatingDraft}
                      onClick={() =>
                        setQuestions((current) =>
                          current.filter((_, itemIndex) => itemIndex !== index),
                        )
                      }
                    >
                      <DeleteOutlineIcon />
                    </IconButton>
                  ) : null}
                </Box>
              ))}
            </div>
            {!questionsReadOnly ? (
              <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
                <Button
                  variant="outlined"
                  startIcon={<AddIcon />}
                  disabled={savingQuestions || generatingDraft}
                  onClick={() =>
                    setQuestions((current) => [...current, { prompt: '', isRequired: true }])
                  }
                >
                  Add question
                </Button>
                <Button
                  variant="contained"
                  onClick={() => void saveQuestions()}
                  disabled={savingQuestions || generatingDraft}
                >
                  {savingQuestions ? 'Saving…' : 'Save questions'}
                </Button>
              </div>
            ) : null}
          </Surface>
        </Section>
      ) : null}

      {aiCriteria && aiManualReviewItems && aiManualReviewItems.length > 0 ? (
        <Section
          title="Recommended for manual / interview review"
          description="These requirements are difficult to verify reliably by CV keyword matching (such as soft skills or current enrollment status). Review them manually during screening or interviews."
          id="ai-manual-review-items"
        >
          <Surface>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 12 }}>
              {aiManualReviewItems.map((item, idx) => (
                <li
                  key={`${item.name}-${idx}`}
                  style={{
                    paddingTop: idx === 0 ? 0 : 12,
                    borderTop: idx === 0 ? 'none' : `1px solid ${tokens.border}`,
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{item.name}</div>
                  <div style={{ fontSize: 13.5, color: tokens.textSecondary, marginTop: 2 }}>
                    {item.reason}
                  </div>
                  {item.sourceQuote ? (
                    <div style={{ fontSize: 12.5, color: tokens.textMuted, marginTop: 4 }}>
                      Source ({item.sourceSection === 'preferred' ? 'Preferred' : 'Required'}): “{item.sourceQuote}”
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </Surface>
        </Section>
      ) : null}

      <ConfirmDialog
        open={approveDialogOpen}
        title={`Approve and apply rubric v${publishedDraft?.versionNumber ?? ''}?`}
        description={`Future applications to “${job.title}” will use rubric v${publishedDraft?.versionNumber ?? ''}. Existing applications and pending matching tasks keep their original rubric version.`}
        confirmLabel={approving ? 'Approving…' : `Approve & apply v${publishedDraft?.versionNumber ?? ''}`}
        confirmDisabled={approving}
        cancelDisabled={approving}
        onClose={() => {
          if (!approving) setApproveDialogOpen(false);
        }}
        onConfirm={() => void approveRubric()}
      />

      <ConfirmDialog
        open={discardDialogOpen}
        title={`Discard rubric draft v${publishedDraft?.versionNumber ?? ''}?`}
        description={`Unsaved and saved edits in draft v${publishedDraft?.versionNumber ?? ''} will be deleted. Active rubric v${job.rubric?.versionNumber ?? 1} and the live Published job are unaffected.`}
        confirmLabel={discardingDraft ? 'Discarding…' : 'Discard draft'}
        confirmDisabled={discardingDraft}
        cancelDisabled={discardingDraft}
        destructive
        onClose={() => {
          if (!discardingDraft) setDiscardDialogOpen(false);
        }}
        onConfirm={() => void discardPublishedDraft()}
      />
    </HrShell>
  );
}
