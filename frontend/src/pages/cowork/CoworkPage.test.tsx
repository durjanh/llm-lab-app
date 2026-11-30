// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { coworkService, type CoworkEvent, type CoworkInfo, type CoworkSession } from '@/services/coworkService';
import { statusService, type LiveStatus } from '@/services/statusService';
import CoworkPage, { progressLine, TEMPLATES } from './CoworkPage';

const HOME = '/Users/me';
const NOTES = `${HOME}/Documents/notes`;
const session = (over: Partial<CoworkSession> = {}): CoworkSession => ({
  chat_id: 'c'.repeat(32),
  folder: NOTES,
  access: 'edit',
  created: '2026-11-27T10:00:00+00:00',
  pending: false,
  title: 'notes',
  ...over,
});
const info = (over: Partial<CoworkInfo> = {}): CoworkInfo => ({
  home: HOME,
  limits: { files: 500, megabytes: 50 },
  every: ['hourly', 'daily', 'weekly'],
  waiting: 0,
  permissions: {},
  sessions: [],
  schedules: [],
  ...over,
});
const CHANGES = [
  { path: 'a.txt', change: 'edited' as const, size: 8, diff: '-two\n+TWO' },
  { path: 'summary.docx', change: 'added' as const, size: 900 },
];

function page() {
  return render(
    <MemoryRouter>
      <CoworkPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.spyOn(statusService, 'status').mockResolvedValue({
    models: ['claude-haiku-5-5'],
    default_model: 'claude-haiku-5-5',
  } as unknown as LiveStatus);
  vi.spyOn(coworkService, 'browse').mockImplementation(async (path?: string) =>
    path === NOTES
      ? { path: NOTES, parent: `${HOME}/Documents`, folders: [], can_choose: true }
      : path === `${HOME}/Documents`
        ? { path: `${HOME}/Documents`, parent: HOME, folders: ['notes'], can_choose: true }
        : { path: HOME, parent: null, folders: ['Documents'], can_choose: false },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('progress lines', () => {
  it('says each kind of event in one line, and nothing for the rest', () => {
    expect(
      progressLine({
        type: 'plan',
        plan: {
          steps: [
            { text: 'Read', status: 'done' },
            { text: 'Write', status: 'doing' },
          ],
        },
      }),
    ).toBe('Plan: ✓ Read  · Write');
    expect(progressLine({ type: 'plan' } as CoworkEvent)).toBe('Plan: ');
    expect(progressLine({ type: 'tool_call', name: 'bash' })).toBe('→ bash');
    expect(progressLine({ type: 'tool_call' })).toBe('→ tool');
    expect(progressLine({ type: 'file', file: { name: 'deck.pptx' } })).toBe('Made deck.pptx');
    expect(progressLine({ type: 'file' })).toBe('Made a file');
    expect(progressLine({ type: 'text', text: ' Done. ' })).toBe('Done.');
    expect(progressLine({ type: 'note' })).toBeNull();
    expect(progressLine({ type: 'error', message: 'budget' })).toBe('Stopped: budget');
    expect(progressLine({ type: 'run', run_id: 'r' })).toBeNull();
  });
});

describe('choosing a folder', () => {
  it('jumps straight to a path typed or pasted into the box', async () => {
    const browse = vi.spyOn(coworkService, 'browse');
    page();
    const box = (await screen.findByLabelText('Folder path')) as HTMLInputElement;
    expect(box.value).toBe(HOME); // starts at the home folder it opened on
    fireEvent.change(box, { target: { value: NOTES } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Go' })));
    expect(browse).toHaveBeenCalledWith(NOTES);
    await screen.findByDisplayValue(NOTES); // the box follows the navigation to the typed path
    expect((screen.getByRole('button', { name: 'Work in this folder' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('the Cowork page', () => {
  it('asks permission for a new folder, runs a task, and writes back only the changes chosen', async () => {
    const info1 = info();
    const info2 = info({ permissions: { [NOTES]: { access: 'edit', always: false, granted_at: 'x' } } });
    vi.spyOn(coworkService, 'info')
      .mockResolvedValueOnce(info1)
      .mockResolvedValue({ ...info2, sessions: [session()] });
    const grant = vi.spyOn(coworkService, 'grant').mockResolvedValue(info2.permissions[NOTES]);
    vi.spyOn(coworkService, 'start').mockResolvedValue(session());
    vi.spyOn(coworkService, 'task').mockImplementation(async (_c, _t, _m, onEvent) => {
      onEvent({ type: 'tool_call', name: 'bash' });
      onEvent({ type: 'run', run_id: 'r' });
      onEvent({ type: 'cowork_changes', changes: CHANGES });
    });
    const apply = vi.spyOn(coworkService, 'apply').mockResolvedValue({
      applied: ['summary.docx'],
      conflicts: ['a.txt'],
      backup: 'b1',
    });
    vi.spyOn(coworkService, 'backups').mockResolvedValue([
      {
        id: '20261127T100000-abcdef',
        applied: ['summary.docx'],
        created: ['summary.docx'],
        at: '2026-11-27T10:00:00Z',
      },
    ]);
    const undo = vi.spyOn(coworkService, 'undo').mockResolvedValue({ restored: [], conflicts: ['summary.docx'] }); // changed after the apply
    page();
    await screen.findByText('📁 Documents');
    expect((screen.getByRole('button', { name: 'Work in this folder' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText('📁 Documents'));
    fireEvent.click(await screen.findByText('📁 notes'));
    await screen.findByDisplayValue(NOTES);
    fireEvent.click(screen.getByRole('button', { name: 'Work in this folder' }));
    const dialog = await screen.findByRole('dialog', { name: 'Allow Cowork' });
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Allow edits once' })));
    expect(grant).toHaveBeenCalledWith(NOTES, 'edit', false);
    await screen.findByText(/can edit/);
    fireEvent.click(screen.getByRole('button', { name: TEMPLATES[0].split(':')[0] }));
    expect((screen.getByLabelText('What should Cowork do?') as HTMLTextAreaElement).value).toBe(TEMPLATES[0]);
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'claude-haiku-5-5' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start' })));
    expect(screen.getByText('→ bash')).toBeTruthy();
    expect([...document.querySelectorAll('pre')].some((el) => el.textContent === '-two\n+TWO')).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /edited a\.txt/ })); // keep the edit out
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Apply 1 change to the folder' })));
    expect(apply).toHaveBeenCalledWith('c'.repeat(32), ['summary.docx']);
    expect(screen.getByRole('status').textContent).toContain('Left alone, because you changed them meanwhile: a.txt');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Undo' })));
    expect(undo).toHaveBeenCalledWith('c'.repeat(32), '20261127T100000-abcdef');
    expect(screen.getByText('Kept as you left them, because they changed after the apply: summary.docx')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '↑ Up' }));
    await screen.findByText('📁 notes');
  });

  it('opens an allowed folder at once, and lets permission be read only, always, or cancelled', async () => {
    const allowed = info({ permissions: { [NOTES]: { access: 'read', always: true, granted_at: 'x' } } });
    vi.spyOn(coworkService, 'info').mockResolvedValue(allowed);
    const start = vi.spyOn(coworkService, 'start').mockResolvedValue(session({ access: 'read' }));
    const grant = vi.spyOn(coworkService, 'grant').mockResolvedValue({ access: 'read', always: false, granted_at: '' });
    vi.spyOn(coworkService, 'browse').mockResolvedValue({ path: NOTES, parent: null, folders: [], can_choose: true });
    page();
    await screen.findByText('Folders allowed');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Work in this folder' })));
    expect(start).toHaveBeenCalledWith(NOTES);
    expect(await screen.findByText(/read only\)/)).toBeTruthy();
    cleanup();

    vi.spyOn(coworkService, 'info').mockResolvedValue(info());
    page();
    for (const [name, access, always] of [
      ['Read only', 'read', false],
      ['Always allow edits', 'edit', true],
    ] as const) {
      {
        const target = await screen.findByRole('button', { name: 'Work in this folder' });
        await act(async () => fireEvent.click(target));
      }
      await act(async () => fireEvent.click(screen.getByRole('button', { name })));
      expect(grant).toHaveBeenLastCalledWith(NOTES, access, always);
    }
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Work in this folder' })));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('resumes a session waiting for review, discards it, and shows a read-only folder cannot be written', async () => {
    const waiting = session({ pending: true, access: 'read' });
    vi.spyOn(coworkService, 'info').mockResolvedValue(
      info({ waiting: 1, sessions: [waiting, session({ chat_id: 'd'.repeat(32), title: 'other' })] }),
    );
    vi.spyOn(coworkService, 'changes').mockResolvedValue(CHANGES);
    vi.spyOn(coworkService, 'backups').mockResolvedValue([]);
    const discard = vi.spyOn(coworkService, 'discard').mockResolvedValue(undefined);
    page();
    expect(await screen.findByText('1 task waiting for your review.')).toBeTruthy();
    expect(screen.getByText('review')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'notes' })));
    expect(screen.getByText('Read only: nothing can be written back.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Apply 2 changes to the folder' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(true); // review first
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Discard' })));
    expect(discard).toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Changes' })).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'other' }))); // not pending: no changes asked
    expect(coworkService.changes).toHaveBeenCalledTimes(1);
  });

  it('says when a task changed nothing, can be stopped, and reports what failed', async () => {
    vi.spyOn(coworkService, 'info').mockResolvedValue(info({ sessions: [session()] }));
    vi.spyOn(coworkService, 'backups').mockResolvedValue([]);
    let calls = 0;
    vi.spyOn(coworkService, 'task').mockImplementation(async (_c, _t, _m, onEvent, signal) => {
      calls += 1;
      if (calls === 1) onEvent({ type: 'cowork_changes', changes: [], error: 'Too many files.' });
      else if (calls === 2)
        await new Promise<void>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('stopped'))));
      else throw new Error('The sandbox is not running.');
    });
    page();
    {
      const target = await screen.findByRole('button', { name: 'notes' });
      await act(async () => fireEvent.click(target));
    }
    fireEvent.change(screen.getByLabelText('What should Cowork do?'), { target: { value: 'Tidy' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start' })));
    expect(screen.getByText('No changes: the folder stays as it is.')).toBeTruthy();
    expect(screen.getByText('The changes could not be compared: Too many files.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    {
      const target = await screen.findByRole('button', { name: 'Stop' });
      await act(async () => fireEvent.click(target));
    }
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull());
    expect(document.querySelector('.error')).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start' })));
    expect(screen.getByText('The sandbox is not running.')).toBeTruthy();
  });

  it('schedules a task, lists it, removes it, and takes a folder back', async () => {
    const scheduled = {
      id: 'a'.repeat(12),
      folder: NOTES,
      task: 'Weekly report',
      every: 'weekly' as const,
      model: 'claude-haiku-5-5',
      next_run: '2026-12-04T10:00:00Z',
      last_run: null,
      last_chat: null,
      last_result: 'no changes',
    };
    vi.spyOn(coworkService, 'info').mockResolvedValue(
      info({
        sessions: [session()],
        schedules: [scheduled],
        permissions: { [NOTES]: { access: 'edit', always: true, granted_at: 'x' } },
      }),
    );
    vi.spyOn(coworkService, 'backups').mockResolvedValue([]);
    const add = vi.spyOn(coworkService, 'schedule').mockResolvedValue(scheduled);
    const remove = vi.spyOn(coworkService, 'unschedule').mockResolvedValue(undefined);
    const revoke = vi.spyOn(coworkService, 'revoke').mockResolvedValue(undefined);
    page();
    expect(await screen.findByText(/last: no changes/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'notes' })));
    fireEvent.change(screen.getByLabelText('What should Cowork do?'), { target: { value: 'Weekly report' } });
    fireEvent.change(screen.getByLabelText('How often'), { target: { value: 'daily' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Schedule it' })));
    expect(add).toHaveBeenCalledWith(NOTES, 'Weekly report', 'daily', 'claude-haiku-5-5');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Remove' })));
    expect(remove).toHaveBeenCalledWith('a'.repeat(12));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Take back' })));
    expect(revoke).toHaveBeenCalledWith(NOTES);
  });

  it('shows each failure as a message instead of breaking', async () => {
    const fail = (message: string) => () => Promise.reject(new Error(message));
    vi.spyOn(coworkService, 'info')
      .mockImplementationOnce(fail('info down'))
      .mockResolvedValue(
        info({
          sessions: [session({ pending: true })],
          permissions: { [NOTES]: { access: 'edit', always: false, granted_at: 'x' } },
        }),
      );
    vi.spyOn(coworkService, 'browse').mockImplementationOnce(fail('browse down'));
    vi.spyOn(statusService, 'status').mockImplementation(fail('status down'));
    page();
    await screen.findByText('browse down');
    vi.spyOn(coworkService, 'browse').mockImplementation(fail('cannot open'));
    vi.spyOn(coworkService, 'changes').mockImplementation(fail('changes down'));
    await act(async () => void (await coworkService.info().catch(() => undefined)));
    cleanup();

    vi.spyOn(coworkService, 'info').mockResolvedValue(
      info({
        sessions: [session({ pending: true })],
        permissions: { [NOTES]: { access: 'edit', always: false, granted_at: 'x' } },
      }),
    );
    vi.spyOn(coworkService, 'browse').mockResolvedValue({ path: NOTES, parent: HOME, folders: [], can_choose: true });
    page();
    {
      const target = await screen.findByRole('button', { name: 'notes' });
      await act(async () => fireEvent.click(target));
    }
    expect(screen.getByText('changes down')).toBeTruthy();
    vi.spyOn(coworkService, 'browse').mockImplementation(fail('cannot open'));
    fireEvent.click(screen.getByRole('button', { name: '↑ Up' }));
    await screen.findByText('cannot open');
    vi.spyOn(coworkService, 'start').mockImplementation(fail('start down'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Work in this folder' })));
    expect(screen.getByText('start down')).toBeTruthy();
    vi.spyOn(coworkService, 'grant').mockImplementation(fail('grant down'));
    vi.spyOn(coworkService, 'info').mockResolvedValue(info({ sessions: [session({ pending: true })] }));
    vi.spyOn(coworkService, 'changes').mockResolvedValue(CHANGES);
    vi.spyOn(coworkService, 'backups').mockResolvedValue([
      { id: '20261127T100000-abcdef', applied: ['a.txt'], created: [], at: '2026-11-27T10:00:00Z' },
    ]);
    cleanup();
    vi.spyOn(coworkService, 'browse').mockResolvedValue({ path: NOTES, parent: HOME, folders: [], can_choose: true });
    page();
    {
      const target = await screen.findByRole('button', { name: 'notes' });
      await act(async () => fireEvent.click(target));
    }
    vi.spyOn(coworkService, 'apply').mockImplementation(fail('apply down'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Apply 2 changes to the folder' })));
    expect(screen.getByText('apply down')).toBeTruthy();
    vi.spyOn(coworkService, 'undo').mockImplementation(fail('undo down'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Undo' })));
    expect(screen.getByText('undo down')).toBeTruthy();
    vi.spyOn(coworkService, 'discard').mockImplementation(fail('discard down'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Discard' })));
    expect(screen.getByText('discard down')).toBeTruthy();
    vi.spyOn(coworkService, 'schedule').mockImplementation(fail('schedule down'));
    fireEvent.change(screen.getByLabelText('What should Cowork do?'), { target: { value: 'x' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Schedule it' })));
    expect(screen.getByText('schedule down')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Work in this folder' })));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Allow edits once' })));
    expect(screen.getByText('grant down')).toBeTruthy();
    cleanup();

    vi.spyOn(coworkService, 'info').mockImplementation(fail('info down'));
    page();
    await screen.findByText('info down');
  });
});
