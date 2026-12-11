import { useEffect, useRef, useState, type FormEvent } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import { ApiError } from '../../api/client';
import { trackingApi } from '../../api/tracking';
import { Callout } from '../../components/Callout';
import { Field } from '../../components/FormField';
import { Surface } from '../../components/Surface';

type Step = 'request' | 'verify' | 'sent' | 'unconfirmed';

export function TrackingRecovery() {
  const [step, setStep] = useState<Step>('request');
  const [requestAccepted, setRequestAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  const changeStep = (next: Step) => {
    setStep(next);
    setError(null);
    setRequestAccepted(false);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    const read = (name: string) => String(form.get(name) ?? '').trim();
    const referenceCode = read('referenceCode');
    const email = read('email');
    const challenge = read('challenge');
    if (step === 'request' ? !referenceCode || !email : !challenge) {
      setError(step === 'request' ? 'Enter your application reference code and email address.' : 'Enter the verification code from your email.');
      return;
    }

    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(null);
    try {
      if (step === 'request') {
        await trackingApi.requestRecovery({ referenceCode, email }, controller.signal);
        if (!controller.signal.aborted) {
          setRequestAccepted(true);
          setStep('verify');
        }
      } else {
        const result = await trackingApi.verifyRecovery({ challenge }, controller.signal);
        if (!controller.signal.aborted) changeStep(result);
      }
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (step === 'verify' && cause instanceof ApiError && cause.status === 400 && cause.code === 'INVALID_RECOVERY_CHALLENGE') {
        setError('This verification code is invalid or has expired. Request a new code to continue.');
      } else {
        setError(step === 'request'
          ? 'Could not request a verification code. Try again.'
          : 'Could not confirm verification. Check your inbox before trying again.');
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  if (step === 'sent' || step === 'unconfirmed') {
    return <Callout variant="info" role="status" title="Check your email">
      {step === 'sent'
        ? 'Open the new tracking link in your email to view your application status.'
        : 'A new link was issued, but email delivery could not be confirmed. Check your inbox for the new link.'}
    </Callout>;
  }

  const requesting = step === 'request';
  return (
    <Surface sx={{ mt: 2 }}>
      {requestAccepted ? <Callout variant="info" role="status" title="Check your email">
        If the details match an application, a verification email will be sent.
      </Callout> : null}
      <Box key={step} component="form" onSubmit={(event) => void submit(event)} aria-busy={busy} sx={{ display: 'grid', gap: 2, mt: requestAccepted ? 2 : 0 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>{requesting ? 'Request a verification code' : 'Verify your recovery code'}</h2>
        {requesting ? <>
          <Field id="recovery-reference" name="referenceCode" label="Application reference code" required disabled={busy} inputProps={{ maxLength: 64 }} />
          <Field id="recovery-email" name="email" label="Email address on your application" type="email" autoComplete="email" required disabled={busy} inputProps={{ maxLength: 255 }} />
        </> : (
          <Field id="recovery-challenge" name="challenge" label="Verification code" autoComplete="one-time-code" required disabled={busy} inputProps={{ maxLength: 128 }} />
        )}
        {error ? <Callout variant="error" role="alert">{error}</Callout> : null}
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          <Button type="submit" variant="contained" disabled={busy}>{requesting ? 'Request a code' : 'Verify code'}</Button>
          <Button type="button" variant="text" disabled={busy} onClick={() => changeStep(requesting ? 'verify' : 'request')}>
            {requesting ? 'I have a verification code' : 'Request a new code'}
          </Button>
        </Box>
      </Box>
    </Surface>
  );
}
