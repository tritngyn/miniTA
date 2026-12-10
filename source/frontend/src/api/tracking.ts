import { apiRequest } from './client';
import type { TrackingRequest, TrackingResponse } from './types';

export const trackingApi = {
  view(body: TrackingRequest, signal: AbortSignal) {
    return apiRequest<TrackingResponse>('/public/tracking/view', { method: 'POST', body, signal });
  },
};
