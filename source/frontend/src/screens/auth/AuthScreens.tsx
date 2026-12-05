import { useRef, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ScreenLink as RouterLink, useProductMode, useScreenNavigate, useScreenSearchParams, defaultStaffPath } from '../../routing';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import Avatar from '@mui/material/Avatar';
import { Field } from '../../components/FormField';
import { Callout } from '../../components/Callout';
import { users } from '../../data/fixtures';
import { tokens } from '../../theme';
import { useAuth } from '../../auth/AuthProvider';
import { ApiError } from '../../api/client';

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
  const busy = forceLoading || searchParams.get('state') === 'loading' ||
    (productMode ? auth.status === 'loading' || submitting : false);

  const emailError = !email.trim()
    ? 'Enter your work email address.'
    : !EMAIL_PATTERN.test(email.trim())
      ? 'Enter a complete email address, for example name@company.com.'
      : undefined;
  const passwordError = password ? undefined : 'Enter your password.';
  const invalid = Boolean(emailError || passwordError);
  const loginError = productMode
    ? forcedError && !attempted
      ? 'Check your details and try again.'
      : (auth.error?.status === 401 ? 'Email or password is incorrect. Check your details and try again.' : auth.error?.message)
    : forcedError ? 'Check your details and try again.' : undefined;

  if (productMode && location.pathname === '/login' && auth.status === 'authenticated' && auth.user && !forceLoading && searchParams.get('state') !== 'loading') {
    const from = (location.state as { from?: { pathname?: unknown; search?: unknown; hash?: unknown } } | null)?.from;
    const path = typeof from?.pathname === 'string' ? from.pathname : '';
    const applicantRoute = path === '/applicants' || path.startsWith('/applicants/');
    const managerScorecard = path.startsWith('/hiring-manager/applicants/') && path.endsWith('/scorecard');
    const recruiterOnly = path === '/dashboard' || path === '/jobs' || path.startsWith('/jobs/') ||
      (applicantRoute && (path.endsWith('/scorecard') || path.endsWith('/status')));
    const managerOnly = path.startsWith('/hiring-manager/');
    const deniedByRole = (recruiterOnly && auth.user.role !== 'Recruiter') || (managerOnly && auth.user.role !== 'HiringManager');
    const canReturn = path.startsWith('/') && !path.startsWith('//') &&
      ((applicantRoute && !path.endsWith('/scorecard') && !path.endsWith('/status')) ||
        (recruiterOnly && auth.user.role === 'Recruiter') ||
        (managerScorecard && auth.user.role === 'HiringManager'));
    const target = canReturn
      ? `${path}${typeof from?.search === 'string' ? from.search : ''}${typeof from?.hash === 'string' ? from.hash : ''}`
      : deniedByRole ? '/access-denied' : defaultStaffPath(auth.user.role);
    return <Navigate to={target} replace />;
  }

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAttempted(true);
    if (invalid) return;
    if (!productMode) {
      const known = users.some((user) => user.email.toLowerCase() === email.trim().toLowerCase());
      navigate(known ? '/screens/SCR-06' : '/screens/SCR-02');
      return;
    }
    if (submittingRef.current || submitting) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await auth.login({ email: email.trim(), password });
    } catch {
      // AuthProvider retains the typed API error for this form.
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

        {loginError || (forcedError && !productMode) ? (
          <div style={{ marginBottom: 18 }}>
            <Callout variant="error" role="alert" title={auth.error?.status === 401 || (forcedError && !productMode) ? 'Email or password is incorrect' : 'Sign in could not be completed'}>
              {loginError ?? 'Check your details and try again.'}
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
            {productMode ? 'Your session is managed securely by the miniTA workspace.' : 'Sessions last 30 minutes of inactivity. This prototype has no real authentication.'}
          </p>
        </Box>

        <p style={{ marginTop: 16, fontSize: 13, color: tokens.textSecondary }}>
          Candidate? Open the application link you received instead of signing in.
        </p>
      </div>
    </AuthLayout>
  );
}

export function AccessDeniedScreen() {
  const user = users[1];
  const auth = useAuth();
  const location = useLocation();
  const navigate = useScreenNavigate();
  const productRoute = location.pathname === '/access-denied';
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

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
              <Button variant="contained" onClick={() => void signOut()} disabled={signingOut}>{signingOut ? 'Signing out…' : 'Sign out'}</Button>
            ) : (
              <Button variant="contained" component={RouterLink} to="/screens/SCR-01">Sign out</Button>
            )}
          </div>
        </div>
      </div>
    </AuthLayout>
  );
}
