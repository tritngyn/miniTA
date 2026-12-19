import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import useMediaQuery from '@mui/material/useMediaQuery';
import Button from '@mui/material/Button';
import AssessmentOutlinedIcon from '@mui/icons-material/AssessmentOutlined';
import BadgeOutlinedIcon from '@mui/icons-material/BadgeOutlined';
import GroupAddOutlinedIcon from '@mui/icons-material/GroupAddOutlined';
import WorkOutlineIcon from '@mui/icons-material/WorkOutline';
import type { ReactNode } from 'react';
import { tokens } from '../theme';
import { useAuth } from '../auth/AuthProvider';
import { Callout } from './Callout';

const navItems = [
  { to: '/dashboard', label: 'Dashboard', icon: AssessmentOutlinedIcon },
  { to: '/jobs', label: 'Job postings', icon: WorkOutlineIcon },
  { to: '/applicants', label: 'Applicants', icon: BadgeOutlinedIcon },
  { to: '/team', label: 'Team', icon: GroupAddOutlinedIcon },
];

interface HrShellProps {
  children: ReactNode;
  breadcrumb?: ReactNode;
  headerActions?: ReactNode;
  hiringManagerName?: string;
}

export function HrShell({ children, breadcrumb, headerActions, hiringManagerName }: HrShellProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const auth = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const narrow = useMediaQuery('(max-width: 760px)');
  const compact = narrow && pathname.startsWith('/applicants/');
  const productRoute = pathname !== '/' && pathname !== '/gallery' && !pathname.startsWith('/screens/');
  const recruiter = auth.user?.role === 'Recruiter';
  const items = productRoute
    ? (recruiter ? navItems : [
      { to: '/dashboard', label: 'Dashboard', icon: AssessmentOutlinedIcon },
      { to: '/applicants', label: 'Applicants', icon: BadgeOutlinedIcon },
    ])
    : navItems.slice(0, 3);

  const signOut = async () => {
    setSigningOut(true);
    setSignOutError(null);
    try {
      await auth.logout();
      navigate('/login', { replace: true, state: null });
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : 'Could not sign out. Try again.');
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: compact ? 'column' : 'row', minHeight: '100vh', background: tokens.canvas }}>
      <aside
        style={{
          width: compact ? '100%' : 236,
          flex: compact ? 'none' : '0 0 236px',
          background: tokens.navy,
          borderRight: `1px solid ${tokens.navySoft}`,
          display: 'flex',
          flexDirection: 'column',
          minHeight: compact ? 0 : '100vh',
          alignSelf: 'stretch',
        }}
      >
        <div style={{ padding: compact ? '10px 16px' : '22px 20px 18px' }}>
          <Link
            to="/"
            aria-label="miniTA home"
            className="brand-home-link"
            style={{
              display: 'inline-block',
              fontSize: 17,
              fontWeight: 600,
              letterSpacing: '-0.01em',
              color: tokens.onNavy,
              textDecoration: 'none',
            }}
          >
            miniTA
          </Link>
          <div style={{ fontSize: 12.5, color: tokens.onNavyMuted, marginTop: 2 }}>{auth.user?.workspaceName ?? 'Hiring workspace'}</div>
        </div>

        {(!hiringManagerName || (productRoute && !recruiter)) && <nav aria-label="Main" style={{ padding: '0 12px', flex: 1 }}>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: compact ? '1fr 1fr' : undefined, gap: 2 }}>
            {items.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    className="rail-link"
                    style={({ isActive }) => ({
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      height: 42,
                      padding: '0 10px',
                      borderRadius: 8,
                      textDecoration: 'none',
                      fontSize: 15,
                      fontWeight: isActive ? 600 : 500,
                      color: isActive ? tokens.onNavy : tokens.onNavyMuted,
                      background: isActive ? tokens.navySoft : undefined,
                    })}
                  >
                    <Icon sx={{ fontSize: 20, color: 'inherit' }} />
                    {item.label}
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </nav>}

      </aside>

      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <header
          style={{
            height: compact ? 'auto' : 60,
            flex: compact ? 'none' : '0 0 60px',
            flexWrap: compact ? 'wrap' : 'nowrap',
            overflowWrap: 'anywhere',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            padding: compact ? '12px 16px' : '0 32px',
            background: tokens.surface,
            borderBottom: `1px solid ${tokens.border}`,
          }}
        >
          <div style={{ fontSize: 13.5, color: tokens.textSecondary }}>{breadcrumb}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            {headerActions}
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 500 }}>{auth.user?.name ?? hiringManagerName ?? 'Maya Chen'}</span>
              <span style={{ fontSize: 12.5, color: tokens.textMuted }}>{auth.user?.role === 'HiringManager' || hiringManagerName ? 'Hiring Manager' : 'Recruiter'}</span>
            </div>
            {productRoute && auth.user ? (
              <Button size="small" color="inherit" onClick={() => void signOut()} disabled={signingOut}>
                {signingOut ? 'Signing out…' : 'Sign out'}
              </Button>
            ) : null}
          </div>
        </header>

        <main style={{ flex: 1, padding: compact ? '20px 16px' : '32px 40px 48px', overflowWrap: 'anywhere' }}>
          {signOutError ? <div style={{ marginBottom: 20 }}><Callout variant="error" role="alert" title="Sign out failed">{signOutError}</Callout></div> : null}
          <div style={{ maxWidth: 1160 }}>{children}</div>
        </main>
      </div>
    </div>
  );
}

export function CandidateShell({ children, breadcrumb }: { children: ReactNode; breadcrumb?: ReactNode }) {
  return (
    <div style={{ minHeight: '100vh', background: tokens.canvas, display: 'flex', flexDirection: 'column' }}>
      <header
        className="site-header"
        style={{
          background: tokens.navy,
          borderBottom: `1px solid ${tokens.navySoft}`,
        }}
      >
        <div
          style={{
            maxWidth: 860,
            margin: '0 auto',
            padding: '0 24px',
            height: 60,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
          }}
        >
          <span
            style={{
              fontSize: 17,
              fontWeight: 600,
              letterSpacing: '-0.01em',
              color: tokens.onNavy,
            }}
          >
            miniTA
          </span>
          <span style={{ fontSize: 13.5, color: tokens.onNavyMuted }}>{breadcrumb ?? 'Candidate'}</span>
        </div>
      </header>

      <main style={{ flex: 1, width: '100%', maxWidth: 860, margin: '0 auto', padding: '36px 24px 64px' }}>
        {children}
      </main>

      <footer style={{ padding: '0 24px 28px' }}>
        <div
          style={{
            maxWidth: 860,
            margin: '0 auto',
            fontSize: 12.5,
            color: tokens.textMuted,
            borderTop: `1px solid ${tokens.border}`,
            paddingTop: 14,
          }}
        >
          Your application data is used only for this hiring process and is never published.
        </div>
      </footer>
    </div>
  );
}
