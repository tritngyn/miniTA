import { API_MODE } from './config';
import { apiRequest } from './client';
import type {
  InvitationCreatedResponse,
  InvitationCreateRequest,
  InvitationPreviewResponse,
  InvitationSummaryResponse,
  InviteSignupRequest,
  LoginRequest,
  LogoutResponse,
  SessionResponse,
  SignupRequest,
} from './types';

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

  async signup(input: SignupRequest): Promise<SessionResponse> {
    if (API_MODE === 'mock') return (await getMockAuthApi()).signup(input);
    return apiRequest<SessionResponse>('/auth/signup', { method: 'POST', body: input });
  },

  async validateInvitation(token: string): Promise<InvitationPreviewResponse> {
    if (API_MODE === 'mock') return (await getMockAuthApi()).validateInvitation(token);
    return apiRequest<InvitationPreviewResponse>('/auth/invitations/validate', {
      method: 'POST',
      body: { token },
    });
  },

  async acceptInvite(input: InviteSignupRequest): Promise<SessionResponse> {
    if (API_MODE === 'mock') return (await getMockAuthApi()).acceptInvite(input);
    return apiRequest<SessionResponse>('/auth/signup/invite', { method: 'POST', body: input });
  },

  async listInvitations(): Promise<InvitationSummaryResponse[]> {
    if (API_MODE === 'mock') return (await getMockAuthApi()).listInvitations();
    return apiRequest<InvitationSummaryResponse[]>('/auth/invitations');
  },

  async createInvitation(
    input: InvitationCreateRequest,
    csrfToken: string,
  ): Promise<InvitationCreatedResponse> {
    if (API_MODE === 'mock') return (await getMockAuthApi()).createInvitation(input);
    return apiRequest<InvitationCreatedResponse>('/auth/invitations', {
      method: 'POST',
      body: input,
      csrfToken,
    });
  },

  async revokeInvitation(
    invitationId: string,
    csrfToken: string,
  ): Promise<InvitationSummaryResponse> {
    if (API_MODE === 'mock') return (await getMockAuthApi()).revokeInvitation(invitationId);
    return apiRequest<InvitationSummaryResponse>(
      `/auth/invitations/${encodeURIComponent(invitationId)}`,
      { method: 'DELETE', csrfToken },
    );
  },

  async logout(csrfToken: string): Promise<LogoutResponse> {
    if (API_MODE === 'mock') return (await getMockAuthApi()).logout();
    return apiRequest<LogoutResponse>('/auth/logout', { method: 'POST', csrfToken });
  },
};
