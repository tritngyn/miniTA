import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import MenuItem from '@mui/material/MenuItem';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import { authApi } from '../../api/auth';
import { ApiError } from '../../api/client';
import type {
  InvitationCreatedResponse,
  InvitationSummaryResponse,
  StaffRole,
} from '../../api/types';
import { useAuth } from '../../auth/AuthProvider';
import { HrShell } from '../../components/AppShell';
import { Callout } from '../../components/Callout';
import { Field } from '../../components/FormField';
import { PageHeader, Section } from '../../components/PageHeader';
import { Surface } from '../../components/Surface';
import { formatDate } from '../../data/store';
import { tokens } from '../../theme';

export function TeamInvitations() {
  const { user, csrfToken, refreshSession } = useAuth();
  const [invitations, setInvitations] = useState<InvitationSummaryResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<StaffRole>('HiringManager');
  const [sendEmail, setSendEmail] = useState(false);
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [createdInvite, setCreatedInvite] = useState<InvitationCreatedResponse | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  const loadInvitations = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setInvitations(await authApi.listInvitations());
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : 'Could not load invitations.');
      if (cause instanceof ApiError && cause.status === 401) void refreshSession();
    } finally {
      setLoading(false);
    }
  }, [refreshSession]);

  useEffect(() => {
    void loadInvitations();
  }, [loadInvitations]);

  const submitInvite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (creating) return;
    setFormError(null);
    setFieldErrors({});
    setCopyFeedback(null);
    if (!email.trim()) {
      setFieldErrors({ email: 'Enter the colleague’s email address.' });
      return;
    }
    if (!csrfToken) {
      setFormError('Your session is missing its CSRF token. Sign in again.');
      return;
    }
    setCreating(true);
    try {
      const created = await authApi.createInvitation(
        { email: email.trim(), role, sendEmail },
        csrfToken,
      );
      setCreatedInvite(created);
      setEmail('');
      setInvitations((current) => [created, ...current]);
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Could not create invitation.');
      if (cause instanceof ApiError) {
        setFieldErrors(cause.fieldErrors);
        if (cause.status === 401) void refreshSession();
      }
    } finally {
      setCreating(false);
    }
  };

  const revokeInvite = async (invitationId: string) => {
    if (!csrfToken || revokingId) return;
    setRevokingId(invitationId);
    setFormError(null);
    try {
      const updated = await authApi.revokeInvitation(invitationId, csrfToken);
      setInvitations((current) =>
        current.map((item) => (item.id === invitationId ? updated : item)),
      );
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Could not revoke invitation.');
      if (cause instanceof ApiError && cause.status === 401) void refreshSession();
    } finally {
      setRevokingId(null);
    }
  };

  const inviteUrl = createdInvite
    ? new URL(createdInvite.invitePath, window.location.origin).toString()
    : null;

  const copyInviteUrl = async () => {
    if (!inviteUrl) return;
    setCopyFeedback(null);
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopyFeedback('Invite link copied.');
    } catch {
      setCopyFeedback('Could not copy automatically. Copy the link below.');
    }
  };

  return (
    <HrShell breadcrumb="Team & invitations">
      <PageHeader
        title="Team & invitations"
        description={`Invite Recruiters or Hiring Managers to join ${user?.workspaceName ?? 'your workspace'}.`}
      />

      <Section
        title="Invite a team member"
        description="Invitations are single-use, time-limited, and locked to the specified email and role."
        id="team-invite-form"
      >
        <Surface>
          {formError ? (
            <div style={{ marginBottom: 16 }}>
              <Callout variant="error" role="alert" title="Could not send invitation">
                {formError}
              </Callout>
            </div>
          ) : null}

          {createdInvite && inviteUrl ? (
            <div style={{ marginBottom: 18 }}>
              <Callout
                variant="success"
                role="status"
                title={`Invitation created for ${createdInvite.email}`}
              >
                <div style={{ marginBottom: 8 }}>
                  Role:{' '}
                  <strong>
                    {createdInvite.role === 'HiringManager' ? 'Hiring Manager' : 'Recruiter'}
                  </strong>
                  {' · '}Email delivery: {createdInvite.emailDeliveryStatus}
                </div>
                <div
                  style={{
                    fontFamily: 'monospace',
                    fontSize: 12.5,
                    overflowWrap: 'anywhere',
                    padding: '8px 10px',
                    borderRadius: 6,
                    background: tokens.surface,
                    border: `1px solid ${tokens.border}`,
                  }}
                >
                  {inviteUrl}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10 }}>
                  <Button size="small" variant="outlined" onClick={() => void copyInviteUrl()}>
                    Copy invite link
                  </Button>
                  {copyFeedback ? (
                    <span role="status" style={{ fontSize: 13, color: tokens.textSecondary }}>
                      {copyFeedback}
                    </span>
                  ) : null}
                </div>
              </Callout>
            </div>
          ) : null}

          <Box component="form" noValidate onSubmit={(event) => void submitInvite(event)} aria-busy={creating}>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: '1.5fr 1fr auto' },
                gap: 2,
                alignItems: 'start',
              }}
            >
              <Field
                id="team-invite-email"
                label="Colleague email"
                type="email"
                required
                value={email}
                disabled={creating}
                onChange={(event) => setEmail(event.target.value)}
                error={Boolean(fieldErrors.email)}
                helperText={fieldErrors.email}
              />
              <Field
                id="team-invite-role"
                select
                label="Role"
                value={role}
                disabled={creating}
                onChange={(event) => setRole(event.target.value as StaffRole)}
              >
                <MenuItem value="HiringManager">Hiring Manager</MenuItem>
                <MenuItem value="Recruiter">Recruiter</MenuItem>
              </Field>
              <Button
                type="submit"
                variant="contained"
                disabled={creating}
                sx={{ mt: { md: '26px' }, height: 42 }}
              >
                {creating ? 'Creating…' : 'Create invite link'}
              </Button>
            </Box>
            <FormControlLabel
              sx={{ mt: 1 }}
              control={
                <Checkbox
                  checked={sendEmail}
                  disabled={creating}
                  onChange={(event) => setSendEmail(event.target.checked)}
                />
              }
              label="Also send invitation email via SMTP when configured"
            />
          </Box>
        </Surface>
      </Section>

      <Section title="Workspace invitations" id="team-invite-list">
        {loadError ? (
          <Callout variant="error" role="alert" title="Could not load invitations">
            {loadError}
          </Callout>
        ) : loading ? (
          <p role="status">Loading invitations…</p>
        ) : invitations.length === 0 ? (
          <Surface>
            <p style={{ margin: 0, color: tokens.textSecondary }}>
              No invitations have been created for this workspace yet.
            </p>
          </Surface>
        ) : (
          <TableContainer
            sx={{
              background: tokens.surface,
              border: `1px solid ${tokens.border}`,
              borderRadius: '10px',
            }}
          >
            <Table aria-label="Workspace invitations">
              <TableHead>
                <TableRow>
                  <TableCell>Email</TableCell>
                  <TableCell>Role</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Expires</TableCell>
                  <TableCell align="right">Action</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {invitations.map((inv) => (
                  <TableRow key={inv.id}>
                    <TableCell>{inv.email}</TableCell>
                    <TableCell>{inv.role === 'HiringManager' ? 'Hiring Manager' : 'Recruiter'}</TableCell>
                    <TableCell>{inv.status}</TableCell>
                    <TableCell>{formatDate(inv.expiresAt)}</TableCell>
                    <TableCell align="right">
                      {inv.status === 'Pending' ? (
                        <Button
                          size="small"
                          color="error"
                          disabled={revokingId === inv.id}
                          onClick={() => void revokeInvite(inv.id)}
                        >
                          {revokingId === inv.id ? 'Revoking…' : 'Revoke'}
                        </Button>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Section>
    </HrShell>
  );
}
