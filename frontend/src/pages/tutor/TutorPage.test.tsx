// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { statusService, type LiveStatus } from '@/services/statusService';
import { tutorPeopleService, type PeopleListing } from '@/services/tutorPeopleService';
import { Avatar } from './avatar';
import TutorPage from './TutorPage';

vi.mock('./avatar', () => ({ Avatar: { open: vi.fn() }, faceKey: (who: string) => who }));

const ME = {
  id: 'abc123',
  name: 'Durjan',
  body: 'M' as const,
  avatar: 'custom',
  voice: 'en-GB-ThomasNeural',
  locale: 'en-GB',
  avatar_url: '/api/tutor/people/abc123/avatar.glb?v=1',
  personal: null,
};
const LISTING = { people: [ME], standard_voices: {}, built_in_avatars: {} } as unknown as PeopleListing;

function page() {
  return render(
    <MemoryRouter>
      <TutorPage />
    </MemoryRouter>,
  );
}

describe('the tutor page when a face will not load', () => {
  beforeEach(() => {
    vi.spyOn(statusService, 'status').mockResolvedValue({ available: false } as LiveStatus);
    vi.spyOn(tutorPeopleService, 'list').mockResolvedValue(LISTING);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('sends a built-in face that will not load to the README, and can still load another after it', async () => {
    // Found in review: when the first face failed, no other face could ever load.
    const fake = { who: '', dispose: vi.fn(), show: vi.fn(), shows: (w: string) => w === fake.who };
    fake.show.mockImplementation(async (who: string) => {
      if (who === 'sonia') throw new Error('404');
      fake.who = who;
    });
    vi.mocked(Avatar.open).mockResolvedValue(fake as unknown as Avatar);
    page();
    expect(await screen.findByText(/The avatar could not load: 404\. Are the model files/)).toBeTruthy();
    await act(async () => fireEvent.change(screen.getByLabelText('Tutor'), { target: { value: 'en-GB-RyanNeural' } }));
    expect(fake.who).toBe('ryan');
    expect(screen.queryByText(/could not load/)).toBeNull();
  });

  it('says when the 3D view itself cannot start', async () => {
    vi.mocked(Avatar.open).mockRejectedValue(new Error('WebGL is off'));
    page();
    expect(await screen.findByText('The 3D view could not start: WebGL is off. Try reloading the page.')).toBeTruthy();
    expect((screen.getByLabelText('Tutor') as HTMLSelectElement).disabled).toBe(false);
  });

  it("asks for a new upload when a person's own face cannot be animated", async () => {
    // Found in use: a face made from a photo had no rig, and the page pointed at the README's built-in model files.
    localStorage.setItem('tutor.settings', JSON.stringify({ voice: `person:${ME.id}` }));
    const show = vi.fn(async (who: string) => {
      if (who.startsWith('custom:')) throw new Error('Avatar object Hips not found');
    });
    vi.mocked(Avatar.open).mockResolvedValue({ shows: () => false, show, dispose: vi.fn() } as unknown as Avatar);
    page();
    expect(await screen.findByText(/This person's face cannot be animated: Avatar object Hips not found/)).toBeTruthy();
    expect(show).toHaveBeenCalledWith(`custom:${ME.id}`, expect.any(Function));
  });

  it('lets another person be chosen after a face fails, and tries the failed one again on coming back', async () => {
    // Found in review: after a failed face the page stayed "loading", so the tutor list was disabled for good; and
    // then a failed face was never tried again, even after choosing someone else and coming back.
    localStorage.setItem('tutor.settings', JSON.stringify({ voice: `person:${ME.id}` }));
    const fake = { who: '', dispose: vi.fn(), show: vi.fn(), shows: (w: string) => w === fake.who };
    fake.show.mockImplementation(async (who: string) => {
      if (who.startsWith('custom:')) throw new Error('Avatar object Hips not found');
      fake.who = who;
    });
    vi.mocked(Avatar.open).mockResolvedValue(fake as unknown as Avatar);
    page();
    expect(await screen.findByText(/cannot be animated/)).toBeTruthy();
    const tries = () => fake.show.mock.calls.filter(([w]) => w === `custom:${ME.id}`).length;
    expect(tries()).toBe(1); // not again in a loop
    const tutor = screen.getByLabelText('Tutor') as HTMLSelectElement;
    expect(tutor.disabled).toBe(false);
    await act(async () => fireEvent.change(tutor, { target: { value: 'en-GB-RyanNeural' } }));
    expect(fake.show).toHaveBeenLastCalledWith('ryan', expect.any(Function));
    expect(screen.queryByText(/cannot be animated/)).toBeNull();
    await act(async () => fireEvent.change(tutor, { target: { value: `person:${ME.id}` } }));
    expect(tries()).toBe(2); // coming back tries it again
    await act(async () => fireEvent.change(tutor, { target: { value: 'en-GB-RyanNeural' } }));
    expect(fake.who).toBe('ryan'); // and back to a face already shown
  });
});
