import { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { defaultStaffPath, ScreenLink as RouterLink, useProductMode, useScreenNavigate, useScreenSearchParams } from '../../routing';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import Avatar from '@mui/material/Avatar';
import { authApi } from '../../api/auth';
import { ApiError } from '../../api/client';
import type { InvitationPreviewResponse } from '../../api/types';
import { Field } from '../../components/FormField';
import { Callout } from '../../components/Callout';
import { formatDate } from '../../data/store';
import { users } from '../../data/fixtures';
import { tokens } from '../../theme';
import { useAuth } from '../../auth/AuthProvider';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ minHeight: '100vh', background: tokens.canvas, display: 'flex', flexDirection: 'column' }}>
      <header className="site-header" style={{ background: tokens.navy, borderBottom: `1px solid ${tokens.navySoft}` }}>
        <div
          style={{
            maxWidth: 1100,
            margin: '0 auto',
            padding: '0 24px',
            height: 60,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <span style={{ fontSize: 17, fontWeight: 600, letterSpacing: '-0.01em', color: tokens.onNavy }}>miniTA</span>
          <span style={{ fontSize: 13.5, color: tokens.onNavyMuted }}>Internal workspace</span>
        </div>
      </header>
      <main style={{ flex: 1, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '64px 24px' }}>
        {children}
      </main>
      <footer style={{ padding: '0 24px 28px', textAlign: 'center', fontSize: 12.5, color: tokens.textMuted }}>
        Authorized users only. Contact your administrator if you need access.
      </footer>
    </div>
  );
}

export function LoginScreen({ forcedError = false, forceLoading = false }: { forcedError?: boolean; forceLoading?: boolean }) {
  const navigate = useScreenNavigate();
  const location = useLocation();
  const auth = useAuth();
  const productMode = useProductMode();
  const [searchParams] = useScreenSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const busy = forceLoading || searchParams.get('state') === 'loading' || submitting || auth.status === 'loading';

  const emailError = !email.trim()
    ? 'Enter your work email address.'
    : !EMAIL_PATTERN.test(email.trim())
      ? 'Enter a complete email address, for example name@company.com.'
      : undefined;
  const passwordError = password ? undefined : 'Enter your password.';
  const invalid = Boolean(emailError || passwordError);
  const loginError = forcedError
    ? 'Check your details and try again.'
    : auth.error?.status === 401
      ? 'Email or password is incorrect. Check your details and try again.'
      : auth.error?.message;

  if (location.pathname === '/login' && auth.status === 'authenticated' && auth.user && !forcedError && !forceLoading && searchParams.get('state') !== 'loading') {
    const from = (location.state as { from?: { pathname?: unknown; search?: unknown; hash?: unknown } } | null)?.from;
    const path = typeof from?.pathname === 'string' ? from.pathname : '';
    const applicantRoute = path === '/applicants' || path.startsWith('/applicants/');
    const managerScorecard = path.startsWith('/hiring-manager/applicants/') && path.endsWith('/scorecard');
    const recruiterOnly = path === '/dashboard' || path === '/team' || path === '/jobs' || path.startsWith('/jobs/') ||
      (applicantRoute && (path.endsWith('/scorecard') || path.endsWith('/status')));
    const managerOnly = path.startsWith('/hiring-manager/');
    const deniedByRole = (recruiterOnly && auth.user.role !== 'Recruiter') || (managerOnly && auth.user.role !== 'HiringManager');
    const canReturn = path.startsWith('/') && !path.startsWith('//') &&
      ((applicantRoute && !path.endsWith('/scorecard') && !path.endsWith('/status')) ||
        (recruiterOnly && auth.user.role === 'Recruiter') ||
        (managerScorecard && auth.user.role === 'HiringManager'));
    const target = canReturn
      ? `${path}${typeof from?.search === 'string' ? from.search : ''}${typeof from?.hash === 'string' ? from.hash : ''}`
      : deniedByRole ? '/access-denied' : auth.user.role === 'Recruiter' ? '/dashboard' : '/applicants';
    return <Navigate to={target} replace />;
  }

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || busy) return;
    setAttempted(true);
    if (invalid) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const session = await auth.login({ email: email.trim(), password });
      if (!productMode) {
        navigate(session.user.role === 'Recruiter' ? '/screens/SCR-06' : '/screens/SCR-04');
      }
    } catch {
      // AuthProvider stores the API error for the form to render.
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout>
      <div style={{ width: '100%', maxWidth: 420 }}>
        <h1 style={{ margin: 0, fontSize: 26, fontWeight: 600, letterSpacing: '-0.02em' }}>Sign in to miniTA</h1>
        <p style={{ margin: '8px 0 22px', fontSize: 14.5, color: tokens.textSecondary }}>
          Use your work account to manage job postings and applicant reviews.
        </p>

        {loginError ? (
          <div style={{ marginBottom: 18 }}>
            <Callout variant="error" role="alert" title={auth.error?.status === 401 || forcedError ? 'Email or password is incorrect' : 'Sign in could not be completed'}>
              {loginError}
            </Callout>
          </div>
        ) : null}

        <Box
          component="form"
          noValidate
          onSubmit={submit}
          aria-busy={busy}
          sx={{
            background: tokens.surface,
            border: `1px solid ${tokens.border}`,
            borderRadius: '10px',
            padding: '22px 22px 20px',
          }}
        >
          <div style={{ display: 'grid', gap: 16 }}>
            <Field
              id="login-email"
              label="Work email"
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              error={attempted && Boolean(emailError || auth.error?.fieldErrors.email)}
              helperText={attempted ? emailError ?? auth.error?.fieldErrors.email : undefined}
            />
            <Field
              id="login-password"
              label="Password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              error={attempted && Boolean(passwordError || auth.error?.fieldErrors.password)}
              helperText={attempted ? passwordError ?? auth.error?.fieldErrors.password : undefined}
            />
          </div>

          <Button
            type="submit"
            variant="contained"
            fullWidth
            disabled={busy}
            sx={{ marginTop: '20px' }}
          >
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
          <p style={{ margin: '12px 0 0', fontSize: 12.5, color: tokens.textMuted }}>
            Your session is managed securely by the miniTA workspace.
          </p>
        </Box>

        <p style={{ marginTop: 16, fontSize: 13.5, color: tokens.textSecondary }}>
          New to miniTA?{' '}
          <RouterLink to="/signup" style={{ fontWeight: 500 }}>
            Sign up to create a workspace
          </RouterLink>{' '}
          or join with an invite link.
        </p>

        <p style={{ marginTop: 8, fontSize: 13, color: tokens.textSecondary }}>
          Candidate? Open the application link you received instead of signing in.
        </p>
      </div>
    </AuthLayout>
  );
}

function inviteErrorTitle(code?: string): string {
  switch (code) {
    case 'INVITE_TOKEN_MISSING':
      return 'Invitation link is missing';
    case 'INVITE_TOKEN_EXPIRED':
      return 'Invitation link has expired';
    case 'INVITE_TOKEN_USED':
      return 'Invitation has already been used';
    case 'INVITE_TOKEN_REVOKED':
      return 'Invitation has been revoked';
    case 'EMAIL_ALREADY_EXISTS':
      return 'Account already exists';
    default:
      return 'Invitation link is invalid';
  }
}

export function SignupScreen() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const auth = useAuth();
  const inviteParam = searchParams.get('invite');
  const isInviteMode = inviteParam !== null;

  // Workspace self-signup state
  const [workspaceName, setWorkspaceName] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [apiError, setApiError] = useState<ApiError | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const submittingRef = useRef(false);

  // Invite validation & manual token entry state
  const [manualToken, setManualToken] = useState(inviteParam ?? '');
  const [invitePreview, setInvitePreview] = useState<InvitationPreviewResponse | null>(null);
  const [validatingInvite, setValidatingInvite] = useState(false);
  const [inviteError, setInviteError] = useState<ApiError | null>(null);

  useEffect(() => {
    setApiError(null);
    setFieldErrors({});
    setAttempted(false);
    if (!isInviteMode) {
      setInvitePreview(null);
      setInviteError(null);
      setValidatingInvite(false);
      return;
    }
    const token = (inviteParam ?? '').trim();
    setManualToken(token);
    if (!token) {
      setInvitePreview(null);
      setInviteError(
        new ApiError(422, {
          code: 'INVITE_TOKEN_MISSING',
          message: 'Paste an invitation token or open the full invite link from your recruiter.',
        }),
      );
      setValidatingInvite(false);
      return;
    }
    let active = true;
    setValidatingInvite(true);
    setInviteError(null);
    setInvitePreview(null);
    authApi
      .validateInvitation(token)
      .then((preview) => {
        if (active) setInvitePreview(preview);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setInviteError(
          cause instanceof ApiError
            ? cause
            : new ApiError(0, {
                code: 'INVITE_ERROR',
                message: 'Could not verify the invitation link. Try again.',
              }),
        );
      })
      .finally(() => {
        if (active) setValidatingInvite(false);
      });
    return () => {
      active = false;
    };
  }, [isInviteMode, inviteParam]);

  if (auth.status === 'authenticated' && auth.user && !submitting) {
    return <Navigate to={defaultStaffPath(auth.user.role)} replace />;
  }

  const workspaceError = !isInviteMode && !workspaceName.trim()
    ? 'Enter your workspace or company name.'
    : undefined;
  const nameError = !fullName.trim() ? 'Enter your full name.' : undefined;
  const emailError = isInviteMode
    ? undefined
    : !email.trim()
      ? 'Enter your work email address.'
      : !EMAIL_PATTERN.test(email.trim())
        ? 'Enter a complete email address, for example name@company.com.'
        : undefined;
  const passwordError = !password
    ? 'Choose a password.'
    : password.length < 8
      ? 'Password must be at least 8 characters.'
      : undefined;

  const submitWorkspaceSignup = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;
    setAttempted(true);
    setApiError(null);
    setFieldErrors({});
    if (workspaceError || nameError || emailError || passwordError) return;

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const session = await auth.signup({
        workspaceName: workspaceName.trim(),
        fullName: fullName.trim(),
        email: email.trim(),
        password,
      });
      navigate(defaultStaffPath(session.user.role), { replace: true });
    } catch (cause) {
      if (cause instanceof ApiError) {
        setApiError(cause);
        setFieldErrors(cause.fieldErrors);
      } else {
        setApiError(
          new ApiError(0, {
            code: 'SIGNUP_FAILED',
            message: 'Sign up could not be completed. Try again.',
          }),
        );
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const submitInviteSignup = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || !invitePreview || !inviteParam?.trim()) return;
    setAttempted(true);
    setApiError(null);
    setFieldErrors({});
    if (nameError || passwordError) return;

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const session = await auth.acceptInvite({
        token: inviteParam.trim(),
        fullName: fullName.trim(),
        password,
      });
      navigate(defaultStaffPath(session.user.role), { replace: true });
    } catch (cause) {
      if (cause instanceof ApiError) {
        setApiError(cause);
        setFieldErrors(cause.fieldErrors);
        if (
          [
            'INVITE_TOKEN_INVALID',
            'INVITE_TOKEN_EXPIRED',
            'INVITE_TOKEN_USED',
            'INVITE_TOKEN_REVOKED',
            'EMAIL_ALREADY_EXISTS',
          ].includes(cause.code)
        ) {
          setInviteError(cause);
          setInvitePreview(null);
        }
      } else {
        setApiError(
          new ApiError(0, {
            code: 'SIGNUP_FAILED',
            message: 'Could not accept invitation. Try again.',
          }),
        );
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const applyManualToken = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSearchParams({ invite: manualToken.trim() });
  };

  return (
    <AuthLayout>
      <div style={{ width: '100%', maxWidth: 460 }}>
        <h1 style={{ margin: 0, fontSize: 26, fontWeight: 600, letterSpacing: '-0.02em' }}>
          {isInviteMode ? 'Join a miniTA workspace' : 'Create your miniTA workspace'}
        </h1>
        <p style={{ margin: '8px 0 22px', fontSize: 14.5, color: tokens.textSecondary }}>
          {isInviteMode
            ? 'Accept your team invitation to join an existing workspace with your assigned role.'
            : 'Create a Recruiter account and start with your own private hiring workspace.'}
        </p>

        {isInviteMode ? (
          <>
            {validatingInvite ? (
              <p role="status" style={{ color: tokens.textSecondary }}>
                Verifying your invitation…
              </p>
            ) : null}

            {!validatingInvite && inviteError ? (
              <div style={{ marginBottom: 18 }}>
                <Callout variant="error" role="alert" title={inviteErrorTitle(inviteError.code)}>
                  {inviteError.message}
                </Callout>
                <Box
                  component="form"
                  onSubmit={applyManualToken}
                  sx={{
                    mt: 2,
                    background: tokens.surface,
                    border: `1px solid ${tokens.border}`,
                    borderRadius: '10px',
                    padding: '18px',
                  }}
                >
                  <Field
                    id="invite-token-input"
                    label="Invitation token"
                    value={manualToken}
                    onChange={(event) => setManualToken(event.target.value)}
                    helperText="Paste the invitation token shared by your recruiter."
                  />
                  <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
                    <Button type="submit" variant="contained">
                      Verify invitation
                    </Button>
                    <Button variant="outlined" component={RouterLink} to="/login">
                      Sign in instead
                    </Button>
                    <Button
                      variant="text"
                      onClick={() => setSearchParams({})}
                    >
                      Create new workspace
                    </Button>
                  </div>
                </Box>
              </div>
            ) : null}

            {!validatingInvite && invitePreview ? (
              <>
                <div style={{ marginBottom: 18 }}>
                  <Callout variant="info" role="status" title={`Invited to ${invitePreview.workspaceName}`}>
                    Role: <strong>{invitePreview.role === 'HiringManager' ? 'Hiring Manager' : 'Recruiter'}</strong>
                    {' · '}Expires {formatDate(invitePreview.expiresAt)}
                  </Callout>
                </div>

                {apiError ? (
                  <div style={{ marginBottom: 18 }}>
                    <Callout variant="error" role="alert" title="Could not complete sign up">
                      {apiError.message}
                    </Callout>
                  </div>
                ) : null}

                <Box
                  component="form"
                  noValidate
                  onSubmit={submitInviteSignup}
                  aria-busy={submitting}
                  sx={{
                    background: tokens.surface,
                    border: `1px solid ${tokens.border}`,
                    borderRadius: '10px',
                    padding: '22px 22px 20px',
                  }}
                >
                  <div style={{ display: 'grid', gap: 16 }}>
                    <Field
                      id="invite-email"
                      label="Invited email"
                      value={invitePreview.email}
                      disabled
                      helperText="Bound to your invitation."
                    />
                    <Field
                      id="invite-role"
                      label="Assigned role"
                      value={invitePreview.role === 'HiringManager' ? 'Hiring Manager' : 'Recruiter'}
                      disabled
                    />
                    <Field
                      id="invite-full-name"
                      label="Full name"
                      required
                      autoComplete="name"
                      value={fullName}
                      disabled={submitting}
                      onChange={(event) => setFullName(event.target.value)}
                      error={attempted && Boolean(nameError || fieldErrors.fullName)}
                      helperText={attempted ? nameError ?? fieldErrors.fullName : undefined}
                    />
                    <Field
                      id="invite-password"
                      label="Password"
                      type="password"
                      required
                      autoComplete="new-password"
                      value={password}
                      disabled={submitting}
                      onChange={(event) => setPassword(event.target.value)}
                      error={attempted && Boolean(passwordError || fieldErrors.password)}
                      helperText={
                        attempted
                          ? passwordError ?? fieldErrors.password
                          : 'Use at least 8 characters.'
                      }
                    />
                  </div>
                  <Button
                    type="submit"
                    variant="contained"
                    fullWidth
                    disabled={submitting}
                    sx={{ marginTop: '20px' }}
                  >
                    {submitting ? 'Creating account…' : 'Accept invitation & sign in'}
                  </Button>
                </Box>
              </>
            ) : null}
          </>
        ) : (
          <>
            {apiError ? (
              <div style={{ marginBottom: 18 }}>
                <Callout
                  variant="error"
                  role="alert"
                  title={
                    apiError.code === 'EMAIL_ALREADY_EXISTS'
                      ? 'Email already registered'
                      : 'Sign up could not be completed'
                  }
                >
                  {apiError.message}
                </Callout>
              </div>
            ) : null}

            <Box
              component="form"
              noValidate
              onSubmit={submitWorkspaceSignup}
              aria-busy={submitting}
              sx={{
                background: tokens.surface,
                border: `1px solid ${tokens.border}`,
                borderRadius: '10px',
                padding: '22px 22px 20px',
              }}
            >
              <div style={{ display: 'grid', gap: 16 }}>
                <Field
                  id="signup-workspace-name"
                  label="Workspace / company name"
                  required
                  value={workspaceName}
                  disabled={submitting}
                  onChange={(event) => setWorkspaceName(event.target.value)}
                  error={attempted && Boolean(workspaceError || fieldErrors.workspaceName)}
                  helperText={
                    attempted
                      ? workspaceError ?? fieldErrors.workspaceName
                      : 'Your jobs, applicants and notes stay isolated inside this workspace.'
                  }
                />
                <Field
                  id="signup-full-name"
                  label="Full name"
                  required
                  autoComplete="name"
                  value={fullName}
                  disabled={submitting}
                  onChange={(event) => setFullName(event.target.value)}
                  error={attempted && Boolean(nameError || fieldErrors.fullName)}
                  helperText={attempted ? nameError ?? fieldErrors.fullName : undefined}
                />
                <Field
                  id="signup-email"
                  label="Work email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  disabled={submitting}
                  onChange={(event) => setEmail(event.target.value)}
                  error={attempted && Boolean(emailError || fieldErrors.email)}
                  helperText={attempted ? emailError ?? fieldErrors.email : undefined}
                />
                <Field
                  id="signup-password"
                  label="Password"
                  type="password"
                  required
                  autoComplete="new-password"
                  value={password}
                  disabled={submitting}
                  onChange={(event) => setPassword(event.target.value)}
                  error={attempted && Boolean(passwordError || fieldErrors.password)}
                  helperText={
                    attempted
                      ? passwordError ?? fieldErrors.password
                      : 'Use at least 8 characters.'
                  }
                />
              </div>

              <Button
                type="submit"
                variant="contained"
                fullWidth
                disabled={submitting}
                sx={{ marginTop: '20px' }}
              >
                {submitting ? 'Creating workspace…' : 'Create workspace'}
              </Button>
            </Box>

            <div style={{ marginTop: 16, display: 'grid', gap: 6, fontSize: 13.5, color: tokens.textSecondary }}>
              <div>
                Have an invitation to an existing workspace?{' '}
                <button
                  type="button"
                  onClick={() => setSearchParams({ invite: '' })}
                  style={{
                    background: 'none',
                    border: 0,
                    padding: 0,
                    color: tokens.link,
                    font: 'inherit',
                    fontWeight: 500,
                    cursor: 'pointer',
                    textDecoration: 'underline',
                  }}
                >
                  Use an invite token
                </button>
              </div>
              <div>
                Already have an account?{' '}
                <RouterLink to="/login" style={{ fontWeight: 500 }}>
                  Sign in
                </RouterLink>
              </div>
            </div>
          </>
        )}

        <p style={{ marginTop: 14, fontSize: 13, color: tokens.textSecondary }}>
          Candidate? Open the public job link you received to apply directly.
        </p>
      </div>
    </AuthLayout>
  );
}
export function AccessDeniedScreen() {
  const user = users[1];
  const auth = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const productRoute = location.pathname === '/access-denied';

  const signOut = async () => {
    if (!productRoute) {
      navigate('/screens/SCR-01');
      return;
    }
    setSigningOut(true);
    setSignOutError(null);
    try {
      await auth.logout();
      navigate('/login', { replace: true });
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : 'Could not sign out. Try again.');
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <AuthLayout>
      <div style={{ width: '100%', maxWidth: 520 }}>
        <div
          style={{
            background: tokens.surface,
            border: `1px solid ${tokens.border}`,
            borderRadius: 10,
            padding: '24px 24px 22px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            <Avatar sx={{ width: 36, height: 36, bgcolor: tokens.surfaceSunken, color: tokens.ink }}>
              <LockOutlinedIcon sx={{ fontSize: 19 }} />
            </Avatar>
            <div>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{auth.user?.name ?? user.name}</div>
              <div style={{ fontSize: 12.5, color: tokens.textMuted }}>
                {auth.user?.email ?? user.email} · {auth.user?.role ?? user.role}
              </div>
            </div>
          </div>

          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 600, letterSpacing: '-0.02em' }}>Access denied</h1>
          <p style={{ margin: '8px 0 0', fontSize: 14.5, lineHeight: 1.6, color: tokens.textSecondary }}>
            Your account does not have access to the page you requested. Sign out and use an account with the
            required role, or ask your administrator for access.
          </p>

          <div
            style={{
              marginTop: 16,
              padding: '10px 12px',
              borderRadius: 8,
              background: tokens.surfaceSunken,
              fontSize: 13,
              color: tokens.textSecondary,
            }}
          >
            Requested page: Job postings (internal). Access attempts are logged in production.
          </div>

          {signOutError ? <Callout variant="error" role="alert" title="Sign out failed">{signOutError}</Callout> : null}
          <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
            {productRoute ? (
              <Button variant="contained" onClick={() => void signOut()} disabled={signingOut}>
                {signingOut ? 'Signing out…' : 'Sign out'}
              </Button>
            ) : (
              <Button variant="contained" component={RouterLink} to="/screens/SCR-01">Sign out</Button>
            )}
          </div>
        </div>
      </div>
    </AuthLayout>
  );
}
