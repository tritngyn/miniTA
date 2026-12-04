import { API_MODE } from './config';
import { apiRequest } from './client';
import type { LoginRequest, LogoutResponse, SessionResponse } from './types';

async function getMockAuthApi() {
  return (await import('./mockAuth')).mockAuthApi;
}

export const authApi = {
  async getSession(): Promise<SessionResponse> {
    if (API_MODE === 'mock') return (await getMockAuthApi()).getSession();
    return apiRequest<SessionResponse>('/auth/session');
  },

  async login(credentials: LoginRequest): Promise<SessionResponse> {
    if (API_MODE === 'mock') return (await getMockAuthApi()).login(credentials);
    return apiRequest<SessionResponse>('/auth/login', { method: 'POST', body: credentials });
  },

  async logout(csrfToken: string): Promise<LogoutResponse> {
    if (API_MODE === 'mock') return (await getMockAuthApi()).logout();
    return apiRequest<LogoutResponse>('/auth/logout', { method: 'POST', csrfToken });
  },
};
