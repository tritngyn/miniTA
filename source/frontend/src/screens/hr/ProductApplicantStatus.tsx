import { useEffect, useState } from 'react';
import Button from '@mui/material/Button';
import MenuItem from '@mui/material/MenuItem';
import { ApiError } from '../../api/client';
import { applicantReviewApi } from '../../api/applicantReviewApi';
import type { ApplicantDetail, ApplicationStatus, StatusHistoryItem } from '../../api/applicantReviewTypes';
import { useAuth } from '../../auth/AuthProvider';
import { Callout } from '../../components/Callout';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field } from '../../components/FormField';
import { Section } from '../../components/PageHeader';
import { Surface } from '../../components/Surface';
import { tokens } from '../../theme';

export function ProductApplicantStatus({ applicant, onReload }: {
  applicant: ApplicantDetail;
  onReload: () => void;
}) {
  const { csrfToken, refreshSession } = useAuth();
  const [history, setHistory] = useState<StatusHistoryItem[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [selected, setSelected] = useState<ApplicationStatus | ''>('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const canUpdate = applicant.permissions.canUpdateStatus && applicant.permissions.allowedTransitions.length > 0;
  const conflict = saveError instanceof ApiError && saveError.status === 409;

  useEffect(() => {
    const controller = new AbortController();
    void applicantReviewApi.getStatusHistory(applicant.id, controller.signal).then((result) => {
      if (!controller.signal.aborted) setHistory(result.items);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      setHistoryError(error instanceof Error ? error.message : 'Could not load the status history.');
      if (error instanceof ApiError && error.status === 401) void refreshSession();
    });
    return () => controller.abort();
  }, [applicant.id, historyAttempt, refreshSession]);

  async function confirmStatus() {
    if (!csrfToken || !selected || saving || !applicant.permissions.allowedTransitions.includes(selected)) return;
    setSaving(true);
    setSaveError(null);
    try {
      await applicantReviewApi.updateStatus(applicant.id, applicant.status, selected, csrfToken);
      setDialogOpen(false);
      onReload();
    } catch (error) {
      setDialogOpen(false);
      setSaveError(error);
      if (error instanceof ApiError && error.status === 401) void refreshSession();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Section title="Status history" id="product-applicant-status">
      <Surface>
        {canUpdate ? (
          <div style={{ display: 'grid', gap: 12, marginBottom: 20 }}>
            <Field id="product-new-status" label="New status" select value={selected} disabled={saving || conflict}
              onChange={(event) => setSelected(event.target.value as ApplicationStatus)}>
              <MenuItem value="">Choose a status</MenuItem>
              {applicant.permissions.allowedTransitions.map((status) => (
                <MenuItem value={status} key={status}>{status}</MenuItem>
              ))}
            </Field>
            <div>
              <Button variant="outlined" disabled={!csrfToken || !selected || saving || conflict}
                onClick={() => setDialogOpen(true)}>Update status</Button>
            </div>
            {saveError ? (
              <Callout variant="error" role="alert" title="Could not update the status">
                {saveError instanceof Error ? saveError.message : 'Try the update again.'}
                {conflict ? <Button size="small" onClick={onReload}>Reload status</Button> : null}
              </Callout>
            ) : null}
          </div>
        ) : null}
        {historyError ? (
          <Callout variant="error" role="alert" title="Could not load status history">
            {historyError}
            <Button size="small" onClick={() => {
              setHistoryError(null);
              setHistoryAttempt((attempt) => attempt + 1);
            }}>Retry history</Button>
          </Callout>
        ) : history === null ? (
          <p role="status" style={{ margin: 0 }}>Loading status history…</p>
        ) : history.length ? (
          <ul style={{ display: 'grid', gap: 12, paddingLeft: 20, margin: 0 }}>
            {history.map((event) => (
              <li key={event.id}>
                <strong>{event.fromStatus} → {event.toStatus}</strong>
                <div style={{ color: tokens.textSecondary, fontSize: 13 }}>
                  {event.changedByName} · <time dateTime={event.changedAt}>{new Date(event.changedAt).toLocaleString()}</time>
                </div>
              </li>
            ))}
          </ul>
        ) : <p style={{ margin: 0, color: tokens.textSecondary }}>No status changes yet.</p>}
      </Surface>
      <ConfirmDialog open={dialogOpen} title={`Change status to ${selected}?`}
        description={`The candidate will see ${selected} as their official status.`}
        confirmLabel={saving ? 'Saving…' : 'Confirm change'} confirmDisabled={saving}
        onClose={() => { if (!saving) setDialogOpen(false); }} onConfirm={() => void confirmStatus()} />
    </Section>
  );
}
