import { API_BASE_PATH } from './config';
import { ApiError, apiRequest, apiRequestWithStatus } from './client';
import type { ApiErrorResponse, TrackingRequest, TrackingResponse } from './types';

function parseAttachmentFilename(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]).trim() || fallback;
    } catch {
      return fallback;
    }
  }
  const quotedMatch = /filename="([^"]+)"/i.exec(header);
  if (quotedMatch?.[1]?.trim()) return quotedMatch[1].trim();
  const plainMatch = /filename=([^;]+)/i.exec(header);
  if (plainMatch?.[1]?.trim()) return plainMatch[1].trim();
  return fallback;
}

export const trackingApi = {
  view(body: TrackingRequest, signal: AbortSignal) {
    return apiRequest<TrackingResponse>('/public/tracking/view', { method: 'POST', body, signal });
  },
  async downloadCv(
    body: TrackingRequest,
    fallbackFilename = 'cv.pdf',
    signal?: AbortSignal,
  ): Promise<{ blob: Blob; filename: string }> {
    let response: Response;
    try {
      response = await fetch(`${API_BASE_PATH}/public/tracking/cv`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/pdf, application/json',
        },
        body: JSON.stringify(body),
        credentials: 'same-origin',
        signal,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ApiError(0, {
        code: 'NETWORK_ERROR',
        message: 'Could not reach the server to download your CV. Check your connection and try again.',
      });
    }

    if (!response.ok) {
      let payload: Partial<ApiErrorResponse> | undefined;
      try {
        payload = (await response.json()) as Partial<ApiErrorResponse>;
      } catch {
        payload = undefined;
      }
      throw new ApiError(response.status, {
        code: typeof payload?.code === 'string' ? payload.code : 'CV_DOWNLOAD_FAILED',
        message:
          typeof payload?.message === 'string'
            ? payload.message
            : 'Could not download your submitted CV. Try again.',
        fieldErrors: payload?.fieldErrors ?? {},
      });
    }

    const blob = await response.blob();
    const filename = parseAttachmentFilename(
      response.headers.get('Content-Disposition'),
      fallbackFilename,
    );
    return { blob, filename };
  },
  async requestRecovery(body: { referenceCode: string; email: string }, signal: AbortSignal) {
    const { status } = await apiRequestWithStatus('/public/tracking/recovery/request', { method: 'POST', body, signal });
    if (status !== 202) {
      throw new ApiError(502, { code: 'INVALID_RESPONSE', message: 'The server did not accept the recovery request.' });
    }
  },
  async verifyRecovery(body: { challenge: string }, signal: AbortSignal) {
    const { status } = await apiRequestWithStatus('/public/tracking/recovery/verify', { method: 'POST', body, signal });
    if (status === 200) return 'sent';
    if (status === 202) return 'unconfirmed';
    throw new ApiError(502, { code: 'INVALID_RESPONSE', message: 'The server did not confirm verification.' });
  },
};
