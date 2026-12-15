import Box from '@mui/material/Box';
import type { ReactNode } from 'react';
import { tokens } from '../theme';

interface SurfaceProps {
  children: ReactNode;
  padding?: string;
  sx?: Record<string, unknown>;
}

/** White work surface with the standard hairline. */
export function Surface({ children, padding = '20px', sx }: SurfaceProps) {
  return (
    <Box
      sx={{
        background: tokens.surface,
        border: `1px solid ${tokens.border}`,
        borderRadius: '10px',
        padding,
        ...sx,
      }}
    >
      {children}
    </Box>
  );
}

/** Two-column label/value rows used by detail screens; stacks cleanly on narrow mobile viewports. */
export function DetailList({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <Box component="dl" sx={{ margin: 0, display: 'grid', gap: '10px' }}>
      {rows.map((row) => (
        <Box
          key={row.label}
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'minmax(130px, 170px) minmax(0, 1fr)' },
            gap: { xs: '2px', sm: '12px' },
            alignItems: 'baseline',
          }}
        >
          <dt style={{ fontSize: 13.5, color: tokens.textSecondary }}>{row.label}</dt>
          <dd style={{ margin: 0, fontSize: 14.5, color: tokens.ink, overflowWrap: 'anywhere' }}>{row.value}</dd>
        </Box>
      ))}
    </Box>
  );
}
