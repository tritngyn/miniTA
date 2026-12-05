import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import Button from '@mui/material/Button';
import { Callout } from './components/Callout';
import { useAuth } from './auth/AuthProvider';
import type { StaffRole } from './api/types';

function defaultPathForRole(role: StaffRole) {
  return role === 'Recruiter' ? '/dashboard' : '/applicants';
}

export function ProtectedRoute({ children, roles }: { children: ReactNode; roles?: StaffRole[] }) {
  const { status, user, error, refreshSession } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return <main role="status" aria-live="polite" style={{ padding: 32 }}>Loading your session…</main>;
  }

  if (status === 'error') {
    return (
      <main style={{ maxWidth: 620, margin: '64px auto', padding: '0 24px' }}>
        <Callout variant="error" role="alert" title="Could not verify your session">
          {error?.message ?? 'Try again to continue.'}
        </Callout>
        <Button sx={{ mt: 2 }} variant="contained" onClick={() => void refreshSession()}>Try again</Button>
      </main>
    );
  }

  if (status !== 'authenticated' || !user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (roles && !roles.includes(user.role)) {
    return <Navigate to="/access-denied" replace state={{ from: location }} />;
  }

  return <>{children}</>;
}

export function defaultStaffPath(role: StaffRole) {
  return defaultPathForRole(role);
}
