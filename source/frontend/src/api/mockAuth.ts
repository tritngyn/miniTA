import { ApiError } from './client';
import { users } from '../data/fixtures';
import type { LoginRequest, LogoutResponse, SessionResponse, StaffUser } from './types';

const MOCK_PASSWORD = 'secret-demo';
const MOCK_USER_IDS = ['mock-recruiter-01', 'mock-hiring-manager-01', 'mock-hiring-manager-02'];

const MOCK_USERS: StaffUser[] = users.map((user, index) => ({
  id: MOCK_USER_IDS[index],
  name: user.name,
  email: user.email,
  role: user.role === 'Recruiter' ? 'Recruiter' : 'HiringManager',
}));

let activeSession: SessionResponse | null = null;
let csrfSequence = 0;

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

  async logout(): Promise<LogoutResponse> {
    activeSession = null;
    return { ok: true };
  },
};
