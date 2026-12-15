import { apiRequest } from './client';

export type EmailDeliveryStatus = 'Queued' | 'Sent' | 'Failed' | 'Unknown';

function deliveryPath(applicationId: string) {
  return `/applications/${encodeURIComponent(applicationId)}/email-delivery`;
}

export const applicationEmailDeliveryApi = {
  get(applicationId: string, signal: AbortSignal) {
    return apiRequest<{ emailDeliveryStatus: EmailDeliveryStatus }>(deliveryPath(applicationId), { signal });
  },
  resend(applicationId: string, csrfToken: string, signal: AbortSignal) {
    return apiRequest<{ emailDeliveryStatus: 'Queued' }>(`${deliveryPath(applicationId)}/resend`, {
      method: 'POST', csrfToken, signal, expectedStatus: 202,
    });
  },
};
