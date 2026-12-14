import { useRef, useState } from 'react';
import { useScreenSearchParams } from '../../routing';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import { ApplicantHeader } from '../../components/ApplicantHeader';
import { Section } from '../../components/PageHeader';
import { Surface } from '../../components/Surface';
import { Field } from '../../components/FormField';
import { Callout } from '../../components/Callout';
import { formatDate, useDemo } from '../../data/store';
import type { Application } from '../../data/types';
import { tokens } from '../../theme';

export function InternalNotes() {
  const { applications, jobs, addNote } = useDemo();
  const [searchParams] = useScreenSearchParams();
  const application =
    applications.find((item) => item.id === searchParams.get('application')) ?? applications[0];
  const job = jobs.find((item) => item.id === application.jobId);

  return (
    <ApplicantHeader application={application} job={job} active="notes">
      <NotesPanel notes={application.notes} onAddNote={(body) => addNote(application.id, body)} />
    </ApplicantHeader>
  );
}

export function NotesPanel({ notes, onAddNote, product = false }: {
  notes?: Application['notes'];
  onAddNote?: (body: string) => void | Promise<void>;
  product?: boolean;
}) {
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const [attempted, setAttempted] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const noteError = note.trim() ? undefined : 'Write the note before saving.';

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    if (noteError || !onAddNote || saveLock.current) return;
    saveLock.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      await onAddNote(note.trim());
      setNote('');
      setAttempted(false);
      setSaved(true);
    } catch (error) {
      setSaved(false);
      setSaveError(error instanceof Error ? error.message : 'The note could not be saved.');
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  };

  return (
    <Box sx={{
      display: 'grid',
      gridTemplateColumns: product
        ? { xs: 'minmax(0, 1fr)', md: notes && onAddNote ? 'minmax(0, 1fr) minmax(280px, 380px)' : 'minmax(0, 1fr)' }
        : 'minmax(0, 1fr) 380px',
      gap: '20px',
      alignItems: 'start',
    }}>
        {notes && <Section title="Notes" description="Newest first. Internal only — never shown to candidates." id="notes-list">
          {notes.length === 0 ? (
            <Surface>
              <p style={{ margin: 0, fontSize: 14, color: tokens.textSecondary }}>
                {onAddNote ? 'No notes yet. Use the form to record a decision, context or next step.' : 'No notes yet.'}
              </p>
            </Surface>
          ) : (
            <div style={{ display: 'grid', gap: 10 }}>
              {notes.map((item) => (
                <Surface key={item.id} padding="14px 16px">
                  <div style={{ fontSize: 12.5, color: tokens.textMuted }}>
                    {item.author} · {formatDate(item.createdAt)}
                  </div>
                  <p style={{ margin: '5px 0 0', fontSize: 14.5, lineHeight: 1.6, ...(product && { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }) }}>{item.body}</p>
                </Surface>
              ))}
            </div>
          )}
        </Section>}

        {onAddNote && <div>
          <Section title="Add a note" id="add-note">
            <Surface>
              {saved ? (
                <div style={{ marginBottom: 14 }}>
                  <Callout variant="success" role="status">
                    Note saved. The official status is unchanged.
                  </Callout>
                </div>
              ) : null}
              {saveError && <Callout variant="error" role="alert" title="Could not save the note">{saveError}</Callout>}
              <form noValidate onSubmit={submit}>
                <Field
                  id="note-input"
                  label="Note"
                  required
                  multiline
                  minRows={4}
                  value={note}
                  disabled={saving}
                  onChange={(event) => setNote(event.target.value)}
                  error={attempted && Boolean(noteError)}
                  helperText={
                    attempted && noteError ? noteError : 'Decision, rationale and next step. Recruiters only.'
                  }
                />
                <Button type="submit" variant="contained" sx={{ marginTop: '14px' }} disabled={saving || !note.trim()}>
                  Add note
                </Button>
              </form>
              <p style={{ margin: '10px 2px 0', fontSize: 12.5, color: tokens.textMuted }}>
                Candidates never see internal notes (BR-05).
              </p>
            </Surface>
          </Section>
        </div>}
    </Box>
  );
}
