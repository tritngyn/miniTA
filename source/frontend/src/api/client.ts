import { API_BASE_PATH } from './config';
import type { ApiErrorResponse } from './types';

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown | FormData;
  csrfToken?: string;
  signal?: AbortSignal;
  expectedStatus?: number;
  idempotencyKey?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors: Record<string, string>;

  constructor(status: number, body: ApiErrorResponse) {
    super(body.message);
    this.name = 'ApiError';
    this.status = status;
    this.code = body.code;
    this.fieldErrors = body.fieldErrors ?? {};
  }
}

const STATUS_DEFAULTS: Record<number, ApiErrorResponse> = {
  401: { code: 'UNAUTHORIZED', message: 'Your session has expired. Please sign in again.' },
  403: { code: 'FORBIDDEN', message: 'You do not have permission to perform this action.' },
  404: { code: 'NOT_FOUND', message: 'The requested resource could not be found.' },
  409: { code: 'CONFLICT', message: 'The request conflicts with the current server state.' },
  422: { code: 'VALIDATION_ERROR', message: 'Check the highlighted fields and try again.', fieldErrors: {} },
};

function isApiErrorResponse(value: unknown): value is ApiErrorResponse {
  return typeof value === 'object' && value !== null &&
    typeof (value as Record<string, unknown>).code === 'string' &&
    typeof (value as Record<string, unknown>).message === 'string';
}

function isFormData(value: unknown): value is FormData {
  return typeof FormData !== 'undefined' && value instanceof FormData;
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { data } = await apiRequestWithStatus<T>(path, options);
  return data;
}

export async function apiRequestWithStatus<T>(path: string, options: ApiRequestOptions = {}): Promise<{ status: number; data: T }> {
  const endpoint = `${API_BASE_PATH}/${path.replace(/^\/+/, '')}`;
  const method = options.method ?? 'GET';
  const headers = new Headers({ Accept: 'application/json' });
  let body: BodyInit | undefined;

  if (options.body !== undefined) {
    if (isFormData(options.body)) {
      body = options.body;
    } else {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(options.body);
    }
  }
  if (options.csrfToken && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    headers.set('X-CSRF-Token', options.csrfToken);
  }

  if (options.idempotencyKey) headers.set('Idempotency-Key', options.idempotencyKey);

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method,
      headers,
      body,
      credentials: 'same-origin',
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new ApiError(0, { code: 'NETWORK_ERROR', message: 'The API could not be reached. Check your connection and try again.' });
  }

  if (response.ok && options.expectedStatus !== undefined && response.status !== options.expectedStatus) {
    throw new ApiError(502, {
      code: 'UNEXPECTED_STATUS',
      message: `The API returned HTTP ${response.status}; expected HTTP ${options.expectedStatus}.`,
    });
  }

  const responseText = await response.text();
  let payload: unknown;
  if (responseText) {
    try {
      payload = JSON.parse(responseText) as unknown;
    } catch {
      payload = undefined;
    }
  }

  if (!response.ok) {
    const fallback = STATUS_DEFAULTS[response.status] ?? {
      code: 'HTTP_ERROR',
      message: 'The request could not be completed. Please try again.',
    };
    const errorBody = isApiErrorResponse(payload)
      ? { ...fallback, ...payload, fieldErrors: payload.fieldErrors ?? fallback.fieldErrors ?? {} }
      : fallback;
    throw new ApiError(response.status, errorBody);
  }

  if (response.status === 204 || !responseText) return { status: response.status, data: undefined as T };
  if (payload === undefined) {
    throw new ApiError(502, { code: 'INVALID_RESPONSE', message: 'The API returned an unreadable response.' });
  }
  return { status: response.status, data: payload as T };
}
