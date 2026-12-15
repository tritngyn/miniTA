import { Link as RouterLink, useLocation } from 'react-router-dom';
import Button from '@mui/material/Button';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import { CandidateShell } from '../../components/AppShell';
import { Callout } from '../../components/Callout';
import { DetailList, Surface } from '../../components/Surface';
import { tokens } from '../../theme';

interface ApplicationReceipt {
  referenceCode: string;
  emailDeliveryStatus: 'Queued';
}

function isReceipt(value: unknown): value is ApplicationReceipt {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.referenceCode === 'string' &&
    record.emailDeliveryStatus === 'Queued';
}

export function ProductApplicationSubmitted() {
  const location = useLocation();
  const state = location.state as { submissionReceipt?: unknown } | null;
  const receipt = isReceipt(state?.submissionReceipt) ? state.submissionReceipt : null;

  if (!receipt) {
    return (
      <CandidateShell breadcrumb="Application confirmation">
        <div style={{ maxWidth: 640 }}>
          <h1 style={{ margin: '0 0 12px', fontSize: 28, fontWeight: 600, letterSpacing: '-0.02em' }}>Confirmation unavailable</h1>
          <Callout variant="warning" role="status" title="No confirmed submission was found">
            This page only confirms an application after the server returns a successful submission response.
          </Callout>
          <Button sx={{ mt: 2 }} variant="outlined" component={RouterLink} to="/">Return to miniTA</Button>
        </div>
      </CandidateShell>
    );
  }

  return (
    <CandidateShell breadcrumb="Application received">
      <div style={{ maxWidth: 640 }}>
        <CheckCircleOutlineIcon sx={{ fontSize: 34, color: tokens.success }} />
        <h1 style={{ margin: '10px 0 6px', fontSize: 28, fontWeight: 600, letterSpacing: '-0.02em' }}>Application received</h1>
        <p style={{ margin: '0 0 20px', fontSize: 15.5, lineHeight: 1.6, color: tokens.textSecondary }}>
          The server confirmed your application. Keep this reference code for your records.
        </p>
        <Surface>
          <DetailList rows={[
            { label: 'Reference', value: <span className="tabular">{receipt.referenceCode}</span> },
            { label: 'Email status', value: receipt.emailDeliveryStatus },
          ]} />
          <p style={{ margin: '14px 0 0', fontSize: 13.5, lineHeight: 1.6, color: tokens.textSecondary }}>
            The status email is queued for processing. Queued does not mean it has been sent or delivered.
          </p>
        </Surface>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, marginTop: 20 }}>
          <Button variant="outlined" component={RouterLink} to="/">Return to miniTA</Button>
          <Button variant="text" component={RouterLink} to="/candidate/tracking/unavailable">Recover tracking link</Button>
        </div>
      </div>
    </CandidateShell>
  );
}
