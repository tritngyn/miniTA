import { ApiError, apiRequest, apiRequestWithStatus } from './client';
import type { TrackingRequest, TrackingResponse } from './types';

export const trackingApi = {
  view(body: TrackingRequest, signal: AbortSignal) {
    return apiRequest<TrackingResponse>('/public/tracking/view', { method: 'POST', body, signal });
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
