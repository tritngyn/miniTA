import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { ApiError } from '../api/client';
import { authApi } from '../api/auth';
import type { InviteSignupRequest, LoginRequest, SessionResponse, SignupRequest, StaffUser } from '../api/types';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'error';

interface AuthState {
  status: AuthStatus;
  user: StaffUser | null;
  csrfToken: string | null;
  error: ApiError | null;
}

interface AuthContextValue extends AuthState {
  refreshSession: () => Promise<void>;
  login: (credentials: LoginRequest) => Promise<SessionResponse>;
  signup: (input: SignupRequest) => Promise<SessionResponse>;
  acceptInvite: (input: InviteSignupRequest) => Promise<SessionResponse>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const initialState: AuthState = { status: 'loading', user: null, csrfToken: null, error: null };

function authenticatedState(session: SessionResponse): AuthState {
  return { status: 'authenticated', user: session.user, csrfToken: session.csrfToken, error: null };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(initialState);
  const location = useLocation();
  const sessionCheckStarted = useRef(false);

  const refreshSession = useCallback(async () => {
    setState((current) => ({ ...current, status: 'loading', error: null }));
    try {
      setState(authenticatedState(await authApi.getSession()));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setState({ status: 'unauthenticated', user: null, csrfToken: null, error: null });
      } else {
        setState({
          status: 'error',
          user: null,
          csrfToken: null,
          error: error instanceof ApiError ? error : new ApiError(0, { code: 'AUTH_ERROR', message: 'Could not load your session.' }),
        });
      }
    }
  }, []);

  useEffect(() => {
    const publicRoute = location.pathname === '/' || location.pathname === '/gallery' ||
      location.pathname === '/signup' ||
      location.pathname.startsWith('/screens/') || location.pathname.startsWith('/public/') ||
      location.pathname.startsWith('/candidate/');
    if (publicRoute) {
      if (!sessionCheckStarted.current) {
        setState((current) => current.status === 'loading'
          ? { status: 'unauthenticated', user: null, csrfToken: null, error: null }
          : current);
      }
      return;
    }
    if (!sessionCheckStarted.current) {
      sessionCheckStarted.current = true;
      void refreshSession();
    }
  }, [location.pathname, refreshSession]);

  const login = useCallback(async (credentials: LoginRequest) => {
    setState((current) => ({ ...current, status: 'loading', error: null }));
    try {
      const session = await authApi.login(credentials);
      setState(authenticatedState(session));
      return session;
    } catch (error) {
      const apiError = error instanceof ApiError
        ? error
        : new ApiError(0, { code: 'AUTH_ERROR', message: 'Sign in could not be completed. Try again.' });
      setState({
        status: apiError.status === 401 ? 'unauthenticated' : 'error',
        user: null,
        csrfToken: null,
        error: apiError,
      });
      throw apiError;
    }
  }, []);

  const signup = useCallback(async (input: SignupRequest) => {
    const session = await authApi.signup(input);
    sessionCheckStarted.current = true;
    setState(authenticatedState(session));
    return session;
  }, []);

  const acceptInvite = useCallback(async (input: InviteSignupRequest) => {
    const session = await authApi.acceptInvite(input);
    sessionCheckStarted.current = true;
    setState(authenticatedState(session));
    return session;
  }, []);

  const logout = useCallback(async () => {
    if (!state.csrfToken) {
      setState({ status: 'unauthenticated', user: null, csrfToken: null, error: null });
      return;
    }
    try {
      const result = await authApi.logout(state.csrfToken);
      if (!result.ok) {
        throw new ApiError(502, { code: 'LOGOUT_FAILED', message: 'The server did not confirm sign out.' });
      }
      setState({ status: 'unauthenticated', user: null, csrfToken: null, error: null });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setState({ status: 'unauthenticated', user: null, csrfToken: null, error: null });
        return;
      }
      throw error;
    }
  }, [state.csrfToken]);

  const value = useMemo<AuthContextValue>(
    () => ({ ...state, refreshSession, login, signup, acceptInvite, logout }),
    [state, refreshSession, login, signup, acceptInvite, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider.');
  return context;
}
