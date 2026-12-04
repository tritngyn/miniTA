import type { ApiMode } from './types';

const configuredMode = import.meta.env.VITE_API_MODE?.trim().toLowerCase();

if (configuredMode && configuredMode !== 'mock' && configuredMode !== 'real') {
  throw new Error('VITE_API_MODE must be either "mock" or "real".');
}

/** Real same-origin API access is the safe default; fixtures require an explicit mock setting. */
export const API_MODE: ApiMode = configuredMode === 'mock' ? 'mock' : 'real';
export const API_BASE_PATH = '/api';
