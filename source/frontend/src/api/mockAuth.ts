import { ApiError } from './client';
import { users } from '../data/fixtures';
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
  StaffUser,
} from './types';

const MOCK_PASSWORD = 'secret-demo';
const MOCK_USER_IDS = ['mock-recruiter-01', 'mock-hiring-manager-01', 'mock-hiring-manager-02'];

const MOCK_USERS: StaffUser[] = users.map((user, index) => ({
  id: MOCK_USER_IDS[index],
  name: user.name,
  email: user.email,
  role: user.role === 'Recruiter' ? 'Recruiter' : 'HiringManager',
  workspaceId: 'ws_default_01',
  workspaceName: 'miniTA Workspace',
}));

let activeSession: SessionResponse | null = null;
let csrfSequence = 0;
let mockInvitations: (InvitationSummaryResponse & { token: string; workspaceId: string; workspaceName: string })[] = [];

export const mockAuthApi = {
  async getSession(): Promise<SessionResponse> {
    if (!activeSession) {
      throw new ApiError(401, { code: 'UNAUTHORIZED', message: 'Authentication is required.' });
    }
    return structuredClone(activeSession);
  },

  async login(credentials: LoginRequest): Promise<SessionResponse> {
    const user = MOCK_USERS.find(
      (candidate) => candidate.email.toLowerCase() === credentials.email.trim().toLowerCase(),
    );
    if (!user || credentials.password !== MOCK_PASSWORD) {
      throw new ApiError(401, { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
    }
    csrfSequence += 1;
    activeSession = {
      user: structuredClone(user),
      csrfToken: `mock-csrf-${csrfSequence}`,
    };
    return structuredClone(activeSession);
  },

  async signup(input: SignupRequest): Promise<SessionResponse> {
    const email = input.email.trim().toLowerCase();
    if (MOCK_USERS.some((candidate) => candidate.email.toLowerCase() === email)) {
      throw new ApiError(409, {
        code: 'EMAIL_ALREADY_EXISTS',
        message: 'An account with this email already exists.',
        fieldErrors: { email: 'An account with this email already exists.' },
      });
    }
    csrfSequence += 1;
    const newUser: StaffUser = {
      id: `mock-user-${csrfSequence}`,
      name: input.fullName.trim(),
      email,
      role: 'Recruiter',
      workspaceId: `mock-ws-${csrfSequence}`,
      workspaceName: input.workspaceName.trim(),
    };
    MOCK_USERS.push(newUser);
    activeSession = { user: structuredClone(newUser), csrfToken: `mock-csrf-${csrfSequence}` };
    return structuredClone(activeSession);
  },

  async validateInvitation(token: string): Promise<InvitationPreviewResponse> {
    const trimmed = token.trim();
    if (!trimmed) {
      throw new ApiError(422, { code: 'INVITE_TOKEN_MISSING', message: 'An invitation token is required.' });
    }
    const found = mockInvitations.find((inv) => inv.token === trimmed);
    if (!found) {
      throw new ApiError(404, { code: 'INVITE_TOKEN_INVALID', message: 'This invitation link is invalid.' });
    }
    if (found.status === 'Revoked') {
      throw new ApiError(410, { code: 'INVITE_TOKEN_REVOKED', message: 'This invitation has been revoked.' });
    }
    if (found.status === 'Accepted') {
      throw new ApiError(409, { code: 'INVITE_TOKEN_USED', message: 'This invitation has already been used.' });
    }
    return {
      email: found.email,
      role: found.role,
      workspaceName: found.workspaceName,
      expiresAt: found.expiresAt,
    };
  },

  async acceptInvite(input: InviteSignupRequest): Promise<SessionResponse> {
    const found = mockInvitations.find((inv) => inv.token === input.token.trim());
    if (!found) {
      throw new ApiError(404, { code: 'INVITE_TOKEN_INVALID', message: 'This invitation link is invalid.' });
    }
    if (found.status === 'Accepted') {
      throw new ApiError(409, { code: 'INVITE_TOKEN_USED', message: 'This invitation has already been used.' });
    }
    csrfSequence += 1;
    found.status = 'Accepted';
    found.acceptedAt = new Date().toISOString();
    const newUser: StaffUser = {
      id: `mock-user-${csrfSequence}`,
      name: input.fullName.trim(),
      email: found.email,
      role: found.role,
      workspaceId: found.workspaceId,
      workspaceName: found.workspaceName,
    };
    MOCK_USERS.push(newUser);
    activeSession = { user: structuredClone(newUser), csrfToken: `mock-csrf-${csrfSequence}` };
    return structuredClone(activeSession);
  },

  async listInvitations(): Promise<InvitationSummaryResponse[]> {
    const wsId = activeSession?.user.workspaceId;
    return structuredClone(
      mockInvitations
        .filter((inv) => inv.workspaceId === wsId)
        .map(({ token: _t, workspaceId: _w, workspaceName: _n, ...summary }) => summary),
    );
  },

  async createInvitation(input: InvitationCreateRequest): Promise<InvitationCreatedResponse> {
    csrfSequence += 1;
    const token = `mock-invite-${csrfSequence}`;
    const now = new Date();
    const record = {
      id: `mock-inv-${csrfSequence}`,
      email: input.email.trim().toLowerCase(),
      role: input.role,
      status: 'Pending' as const,
      expiresAt: new Date(now.getTime() + (input.expiresInHours ?? 72) * 3600_000).toISOString(),
      acceptedAt: null,
      revokedAt: null,
      createdAt: now.toISOString(),
      token,
      workspaceId: activeSession?.user.workspaceId ?? 'ws_default_01',
      workspaceName: activeSession?.user.workspaceName ?? 'miniTA Workspace',
    };
    mockInvitations = [record, ...mockInvitations];
    return {
      ...record,
      inviteToken: token,
      invitePath: `/signup?invite=${token}`,
      emailDeliveryStatus: 'Skipped',
    };
  },

  async revokeInvitation(invitationId: string): Promise<InvitationSummaryResponse> {
    const found = mockInvitations.find((inv) => inv.id === invitationId);
    if (!found) throw new ApiError(404, { code: 'INVITATION_NOT_FOUND', message: 'Invitation was not found.' });
    found.status = 'Revoked';
    found.revokedAt = new Date().toISOString();
    const { token: _t, workspaceId: _w, workspaceName: _n, ...summary } = found;
    return structuredClone(summary);
  },

  async logout(): Promise<LogoutResponse> {
    activeSession = null;
    return { ok: true };
  },
};
