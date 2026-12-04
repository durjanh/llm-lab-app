// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buddyService, type BuddyEvent, type BuddyInfo } from '@/services/buddyService';
import { tutorService, type TutorConfig } from '@/services';
import { tutorPeopleService, type PeopleListing } from '@/services/tutorPeopleService';
import { Avatar } from '../tutor/avatar';
import BuddyPage, { workItem } from './BuddyPage';
import { spokenSentences } from './call';

// The 3D face and Azure Speech, faked: what was said, heard and shown is recorded, and each test steers what happens.
const fx = vi.hoisted(() => ({
  heard: [] as (string | Error | (() => Promise<string>))[],
  listened: [] as unknown[],
  synthesized: [] as string[],
  synthFails: false,
  stopped: [] as boolean[],
}));
vi.mock('../tutor/speech', async (original) => ({
  ...(await original<typeof import('../tutor/speech')>()),
  Speech: class {
    prepare() {}
    async listen(opts: { onPartial?: (t: string) => void }) {
      fx.listened.push(opts);
      const next = fx.heard.shift() ?? '';
      if (next instanceof Error) throw next;
      const text = typeof next === 'function' ? await next() : next;
      opts.onPartial?.(text);
      return { text, pronunciation: null };
    }
    stopListening(send = true) {
      fx.stopped.push(send);
    }
    async synthesize(text: string) {
      if (fx.synthFails) throw new Error('voice refused');
      fx.synthesized.push(text);
      return { audio: new ArrayBuffer(0) };
    }
  },
}));
vi.mock('../tutor/avatar', () => ({ Avatar: { open: vi.fn() } }));

function fakeAvatar() {
  return {
    show: vi.fn(async () => undefined),
    say: vi.fn(async (_spoken: unknown, onStart?: () => void): Promise<void> => onStart?.()),
    finished: vi.fn(async (): Promise<void> => undefined),
    stop: vi.fn(),
    unlockAudio: vi.fn(async () => undefined),
    gesture: vi.fn(),
    dispose: vi.fn(),
    soundCheck: vi.fn(async () => ({ state: 'running', sampleRate: 48000 })),
    playTo: vi.fn(async (_id: string): Promise<void> => undefined),
  };
}
let face = fakeAvatar();

beforeEach(() => {
  fx.heard = [];
  fx.listened = [];
  fx.synthesized = [];
  fx.synthFails = false;
  fx.stopped = [];
  face = fakeAvatar();
  vi.mocked(Avatar.open)
    .mockReset()
    .mockImplementation(async () => face as unknown as Avatar);
  vi.spyOn(tutorService, 'config').mockResolvedValue({ speech: true } as TutorConfig);
  vi.spyOn(tutorPeopleService, 'list').mockResolvedValue({ people: [] } as unknown as PeopleListing);
  vi.spyOn(buddyService, 'end').mockResolvedValue(undefined); // leaving the page ends its chat
});

const AGENTS = [
  { name: 'Buddy', role: 'Buddy', description: 'The one you talk to.', tools: ['ask_researcher'], version: '2' },
  { name: 'Buddy-Researcher', role: 'the researcher', description: 'Searches.', tools: ['web_search'], version: '2' },
];
const READY: BuddyInfo = { configured: true, ready: true, model: 'gpt-5.4-mini', agents: AGENTS, problem: '' };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear(); // a face chosen in one test must not carry into the next
});

describe('the Buddy page', () => {
  it('turns each streamed event into a line of the work log', () => {
    expect(workItem({ type: 'handoff', to: 'R', role: 'the researcher', task: 'Find x' })).toEqual({
      kind: 'handoff',
      who: 'the researcher',
      text: 'Find x',
    });
    expect(workItem({ type: 'step', who: 'R', kind: 'web_search', detail: 'x' })).toEqual({
      kind: 'web_search',
      who: 'R',
      text: 'x',
    });
    expect(workItem({ type: 'handback', from: 'R', role: 'the researcher', answer: 'X.' })?.kind).toBe('handback');
    expect(workItem({ type: 'run', run_id: '1' })).toBeNull();
  });

  it('says what to set when Foundry is not configured, and sets the team up when it is', async () => {
    vi.spyOn(buddyService, 'info').mockResolvedValueOnce({ ...READY, configured: false, ready: false, model: null });
    render(<BuddyPage />);
    expect(await screen.findByText('FOUNDRY_PROJECT_ENDPOINT')).toBeTruthy();
    cleanup();
    const notSaved = {
      ...READY,
      ready: false,
      agents: AGENTS.map((a) => ({ ...a, version: null })),
      problem: 'Sign in.',
    };
    vi.spyOn(buddyService, 'info').mockResolvedValue(notSaved);
    const setup = vi.spyOn(buddyService, 'setup').mockResolvedValue(READY);
    render(<BuddyPage />);
    expect(await screen.findByText('Sign in.')).toBeTruthy();
    expect(screen.getAllByText('not saved yet')).toHaveLength(2);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Set up in Foundry' })));
    expect(setup).toHaveBeenCalled();
    expect(screen.getAllByText('version 2')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Update the agents' })).toBeTruthy();
    setup.mockRejectedValue(new Error('Foundry refused.'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Update the agents' })));
    expect(screen.getByText('Foundry refused.')).toBeTruthy();
  });

  it('streams a turn: the hand-overs as they happen, then the reply and the cost', async () => {
    vi.spyOn(buddyService, 'info').mockResolvedValue(READY);
    const start = vi.spyOn(buddyService, 'start').mockResolvedValue({ chat_id: 'c1' });
    const events: BuddyEvent[] = [
      { type: 'run', run_id: 'r' },
      { type: 'handoff', to: 'Buddy-Researcher', role: 'the researcher', task: 'Find the rate' },
      { type: 'step', who: 'Buddy-Researcher', kind: 'web_search', detail: 'bank rate' },
      { type: 'handback', from: 'Buddy-Researcher', role: 'the researcher', answer: '4% (Bank of England).' },
      { type: 'reply', text: 'It is 4%, says the Bank of England.', cost_usd: 0.002, total_usd: 0.002 },
    ];
    const turn = vi.spyOn(buddyService, 'turn').mockImplementation(async (_id, _text, onEvent) => {
      events.forEach(onEvent);
    });
    const end = vi.spyOn(buddyService, 'end').mockResolvedValue({});
    render(<BuddyPage />);
    const sample = await screen.findByRole('button', { name: /If I save £350/ });
    await act(async () => fireEvent.click(sample));
    expect(turn.mock.calls[0][1]).toMatch(/^If I save £350/);
    expect(screen.getByText('It is 4%, says the Bank of England.')).toBeTruthy();
    expect(screen.getByText(': Find the rate')).toBeTruthy();
    expect(screen.getByText('Searched the web')).toBeTruthy();
    expect(screen.getByText(/\$0\.0020 in model calls/)).toBeTruthy();
    const box = screen.getByLabelText('Say something to Buddy');
    fireEvent.change(box, { target: { value: 'And next year?' } });
    await act(async () => fireEvent.keyDown(box, { key: 'Enter' }));
    expect(start).toHaveBeenCalledTimes(1); // the same conversation
    expect(turn.mock.calls[1][0]).toBe('c1');
    fireEvent.change(box, { target: { value: 'line one' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true }); // a new line, not a send
    expect(turn).toHaveBeenCalledTimes(2);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'New conversation' })));
    expect(end).toHaveBeenCalledWith('c1');
    expect(screen.queryByText('It is 4%, says the Bank of England.')).toBeNull();
  });

  it('shows a streamed error, a failed send, and a failed info', async () => {
    vi.spyOn(buddyService, 'info').mockResolvedValue(READY);
    vi.spyOn(buddyService, 'start').mockResolvedValue({ chat_id: 'c1' });
    const turn = vi.spyOn(buddyService, 'turn').mockImplementation(async (_id, _text, onEvent) => {
      onEvent({ type: 'error', message: 'Buddy is still answering the last thing you said.' });
    });
    render(<BuddyPage />);
    const box = await screen.findByLabelText('Say something to Buddy');
    fireEvent.change(box, { target: { value: 'Hello' } });
    await act(async () => fireEvent.submit(box.closest('form')!));
    expect(screen.getByText('Buddy is still answering the last thing you said.')).toBeTruthy();
    turn.mockRejectedValue(new Error('budget used up'));
    fireEvent.change(box, { target: { value: 'Hello again' } });
    await act(async () => fireEvent.submit(box.closest('form')!));
    expect(screen.getByText('budget used up')).toBeTruthy();
    expect(screen.queryByText('Buddy is working…')).toBeNull();
    cleanup();
    vi.spyOn(buddyService, 'info').mockRejectedValue(new Error('backend down'));
    render(<BuddyPage />);
    expect(await screen.findByText('backend down')).toBeTruthy();
  });

  it('found in review: New conversation mid-turn ignores the old turn, and a turn without a reply says so', async () => {
    vi.spyOn(buddyService, 'info').mockResolvedValue(READY);
    let finishStart: (v: { chat_id: string }) => void = () => undefined;
    const start = vi
      .spyOn(buddyService, 'start')
      .mockImplementation(() => new Promise((resolve) => (finishStart = resolve)));
    const end = vi.spyOn(buddyService, 'end').mockResolvedValue({});
    let late: (e: BuddyEvent) => void = () => undefined;
    const turn = vi.spyOn(buddyService, 'turn').mockImplementation(async (_id, _text, onEvent) => {
      late = onEvent;
    });
    render(<BuddyPage />);
    const box = await screen.findByLabelText('Say something to Buddy');
    fireEvent.change(box, { target: { value: 'First' } });
    fireEvent.submit(box.closest('form')!);
    // New conversation while the chat is still being started: that chat is ended as soon as it exists
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'New conversation' })));
    await act(async () => finishStart({ chat_id: 'orphan' }));
    expect(end).toHaveBeenCalledWith('orphan');
    expect(turn).not.toHaveBeenCalled();
    // a turn that ends without a reply leaves a message, not a blank bubble
    start.mockResolvedValue({ chat_id: 'c2' });
    fireEvent.change(box, { target: { value: 'Second' } });
    await act(async () => fireEvent.submit(box.closest('form')!));
    expect(screen.getByText('Buddy did not answer. Try again.')).toBeTruthy();
    // events from a turn left behind by New conversation change nothing
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'New conversation' })));
    await act(async () => late({ type: 'reply', text: 'Too late.', cost_usd: 0, total_usd: 0 }));
    expect(screen.queryByText('Too late.')).toBeNull();
    // found in review: an abandoned send unlocked Send while a newer turn was running
    let finishTurn: () => void = () => undefined;
    turn.mockImplementation(async (_id, _text, onEvent) => {
      onEvent({ type: 'notice', message: 'Buddy has started afresh.' });
      await new Promise<void>((resolve) => (finishTurn = resolve));
    });
    fireEvent.change(box, { target: { value: 'Third' } });
    await act(async () => fireEvent.submit(box.closest('form')!));
    expect(screen.getByText('Buddy has started afresh.')).toBeTruthy();
    fireEvent.change(box, { target: { value: 'Fourth' } });
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => finishTurn());
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('a call with Buddy', () => {
  const READY_INFO: BuddyInfo = {
    configured: true,
    ready: true,
    model: 'gpt-5.4-mini',
    agents: [{ name: 'Buddy', role: 'Buddy', description: '', tools: [], version: '1' }],
    problem: '',
  };
  const replyWith = (text: string) =>
    vi.spyOn(buddyService, 'turn').mockImplementation(async (_id, _said, onEvent) => {
      onEvent({ type: 'reply', text, cost_usd: 0.001, total_usd: 0.001 });
    });

  async function joined() {
    vi.spyOn(buddyService, 'info').mockResolvedValue(READY_INFO);
    vi.spyOn(buddyService, 'start').mockResolvedValue({ chat_id: 'c1' });
    render(<BuddyPage />);
    const join = await screen.findByRole('button', { name: 'Join the call' });
    await vi.waitFor(() => expect((join as HTMLButtonElement).disabled).toBe(false));
    return join;
  }

  it('reads a reply aloud as plain sentences, without markdown or addresses', () => {
    expect(spokenSentences('**Yes.** See [the ONS](https://ons.gov.uk) at https://x.y now! Done')).toEqual([
      'Yes.',
      'See the ONS at now!',
      'Done',
    ]);
    expect(spokenSentences('')).toEqual([]);
    // found in review: decimals were split in two, and underscores inside words dropped
    expect(spokenSentences('# Result\n- You will have £21,247.80 after 3.5 years. Use snake_case. Done')).toEqual([
      'Result You will have £21,247.80 after 3.5 years.',
      'Use snake_case.',
      'Done',
    ]);
  });

  it('greets you, then listens and answers hands-free until you stop talking', async () => {
    const turn = replyWith('It is 4. Anything else?');
    fx.heard = ['What is two plus two?', 'And three plus three?', ''];
    const join = await joined();
    await act(async () => fireEvent.click(join));
    await vi.waitFor(() => expect(fx.listened).toHaveLength(3));
    expect(face.unlockAudio).toHaveBeenCalled(); // sound is allowed only after a click
    expect(fx.synthesized).toEqual([
      "Hi, I'm Buddy.",
      'What can I help you with?',
      'It is 4.',
      'Anything else?',
      'It is 4.',
      'Anything else?',
    ]);
    expect(turn.mock.calls[0][1]).toBe('What is two plus two?');
    // found in review: the hands-free loop started a new conversation for every turn, forgetting the last
    expect(buddyService.start).toHaveBeenCalledTimes(1);
    expect(turn.mock.calls.map((c) => c[0])).toEqual(['c1', 'c1']);
    expect(await screen.findByText('Your turn')).toBeTruthy();
    expect(screen.getAllByText('It is 4. Anything else?')).toHaveLength(2);
  });

  it('lets you interrupt, finish talking, type during the call and hang up', async () => {
    let finishSpeaking: () => void = () => undefined;
    face.finished.mockImplementation(() => new Promise<void>((resolve) => (finishSpeaking = resolve)));
    replyWith('Sure.');
    const join = await joined();
    fireEvent.click(screen.getByLabelText(/Hands-free/)); // off: one exchange per press
    await act(async () => fireEvent.click(join));
    expect(await screen.findByText('Speaking')).toBeTruthy();
    expect(screen.getByText('What can I help you with?')).toBeTruthy(); // the caption
    // talking over Buddy stops it and starts listening; Done talking sends what was heard so far
    let hear: (t: string) => void = () => undefined;
    fx.heard = [() => new Promise<string>((resolve) => (hear = resolve))];
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Interrupt' })));
    expect(face.stop).toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Done talking' })));
    expect(fx.stopped).toContain(true);
    face.finished.mockResolvedValue(undefined);
    await act(async () => hear('Thanks'));
    expect(await screen.findByText('Sure.')).toBeTruthy();
    const box = screen.getByLabelText('Say something to Buddy');
    fireEvent.change(box, { target: { value: 'Typed on the call' } });
    await act(async () => fireEvent.submit(box.closest('form')!));
    expect(fx.synthesized.filter((t) => t === 'Sure.')).toHaveLength(2); // typed replies are spoken too
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Hang up' })));
    await act(async () => finishSpeaking()); // the greeting, cut short long ago, ends without changing anything
    expect(fx.stopped).toContain(false);
    expect(screen.getByText('Not in a call')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Join the call' })).toBeTruthy();
  });

  it('says when listening or the voice fails, and when a reply is empty', async () => {
    vi.spyOn(buddyService, 'turn').mockImplementation(async () => undefined); // no reply at all
    fx.heard = [new Error('no microphone')];
    fx.synthFails = true;
    const join = await joined();
    await act(async () => fireEvent.click(join));
    await vi.waitFor(() => expect(screen.getByText('Listening failed: no microphone')).toBeTruthy());
    fx.synthFails = false;
    fx.heard = ['Hello?'];
    fireEvent.click(screen.getByLabelText(/Hands-free/));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Talk' })));
    expect(await screen.findByText('Buddy did not answer. Try again.')).toBeTruthy();
    expect(screen.getByText('Your turn')).toBeTruthy();
  });

  it("stops speaking a reply that was interrupted while it was being made, and reports the voice's failure", async () => {
    let made: () => void = () => undefined;
    replyWith('One. Two.');
    const join = await joined();
    fireEvent.click(screen.getByLabelText(/Hands-free/));
    await act(async () => fireEvent.click(join));
    fx.heard = ['Go'];
    fx.synthFails = true;
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Talk' })));
    expect(await screen.findByText("Buddy's voice failed: voice refused")).toBeTruthy();
    fx.synthFails = false;
    face.say.mockImplementationOnce(() => new Promise<void>((resolve) => (made = resolve)));
    fx.heard = ['Again'];
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Talk' })));
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Interrupt' })).toBeTruthy());
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Interrupt' })));
    await act(async () => made());
    expect(face.say).toHaveBeenCalledTimes(3); // the greeting's two, then One.; Two. is never queued
  });

  it('shows your camera and turns it off, and says when it cannot', async () => {
    const stop = vi.fn();
    const stream = (stopper: () => void) => Object.assign(new MediaStream(), { getTracks: () => [{ stop: stopper }] });
    const getUserMedia = vi.fn(async () => stream(stop));
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
    await joined();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Camera on' })));
    expect(screen.getByLabelText('Your camera')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Camera off' })));
    expect(stop).toHaveBeenCalled(); // the camera light goes off
    getUserMedia.mockRejectedValueOnce(new Error('Permission denied'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Camera on' })));
    expect(await screen.findByText('The camera could not start: Permission denied')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Camera off' })));
    // turned off before the camera answered: it is stopped as soon as it arrives
    let arrive: (s: MediaStream) => void = () => undefined;
    getUserMedia.mockImplementationOnce(
      () => new Promise((resolve) => (arrive = resolve as unknown as (s: MediaStream) => void)),
    );
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Camera on' })));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Camera off' })));
    const late = vi.fn();
    await act(async () => arrive(stream(late)));
    expect(late).toHaveBeenCalled();
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Camera on' })));
    expect(screen.getByText('This browser cannot show a camera.')).toBeTruthy();
  });

  it('puts the backgrounds you choose behind Buddy and you, and your own picture behind you', async () => {
    await joined();
    const tile = screen.getByText('Buddy', { selector: '.bd-tile-name' }).parentElement as HTMLElement;
    expect(tile.style.background).toContain('#f4efe6');
    const buddys = screen.getByLabelText("Buddy's background") as HTMLSelectElement;
    const yours = screen.getByLabelText('Your background') as HTMLSelectElement;
    await act(async () => fireEvent.change(buddys, { target: { value: 'dark' } }));
    expect(tile.style.background).toContain('#16181d');
    await act(async () => fireEvent.change(yours, { target: { value: 'blur' } }));
    expect(yours.value).toBe('blur');
    const input = screen.getByLabelText('A picture to put behind you') as HTMLInputElement;
    await act(async () => fireEvent.change(input, { target: { files: [] } })); // the dialog was cancelled
    expect(yours.value).toBe('blur');
    await act(async () =>
      fireEvent.change(input, { target: { files: [new File(['x'], 'room.png', { type: 'image/png' })] } }),
    );
    await vi.waitFor(() => expect(yours.value).toBe('picture'));
    expect(screen.getAllByRole('option', { name: 'Your picture' })).toHaveLength(2); // Buddy can use it too
    expect(buddys.value).toBe('dark');
    await act(async () =>
      fireEvent.change(input, { target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] } }),
    );
    expect(await screen.findByText(/not a picture/)).toBeTruthy();
  });

  it('remembers the face you choose, including your own people', async () => {
    const setItem = vi.spyOn(localStorage, 'setItem');
    vi.mocked(tutorPeopleService.list).mockResolvedValue({
      people: [
        {
          id: 'me1',
          name: 'Durjan',
          body: 'M',
          avatar: 'custom',
          voice: 'en-GB-ThomasNeural',
          locale: 'en-GB',
          avatar_url: '/me.glb',
          personal: null,
        },
      ],
    } as unknown as PeopleListing);
    await joined();
    const select = screen.getByLabelText('Face and voice') as HTMLSelectElement;
    await vi.waitFor(() => expect(select.options.length).toBe(4));
    await act(async () => fireEvent.change(select, { target: { value: 'person:me1' } }));
    expect(face.show).toHaveBeenLastCalledWith('custom:me1', expect.any(Function));
    expect(setItem).toHaveBeenCalledWith('buddy.face', 'person:me1');
    setItem.mockImplementation(() => {
      throw new Error('private mode');
    });
    await act(async () => fireEvent.change(select, { target: { value: 'en-GB-SoniaNeural' } }));
    expect(face.show).toHaveBeenLastCalledWith('sonia', expect.any(Function));
  });

  it('says when the 3D view, a face or speech is not available', async () => {
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('private mode');
    });
    vi.mocked(Avatar.open).mockRejectedValue(new Error('WebGL is off'));
    vi.mocked(tutorService.config).mockRejectedValue(new Error('down'));
    vi.mocked(tutorPeopleService.list).mockRejectedValue(new Error('down'));
    vi.spyOn(buddyService, 'info').mockResolvedValue(READY_INFO);
    render(<BuddyPage />);
    expect(await screen.findByText('The 3D view could not start: WebGL is off. Try reloading the page.')).toBeTruthy();
    expect(screen.getByText(/the call has no voice/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Join the call' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    vi.mocked(Avatar.open).mockImplementation(async () => face as unknown as Avatar);
    face.show.mockRejectedValue(new Error('fetch failed'));
    render(<BuddyPage />);
    expect(await screen.findByText(/The avatar could not load: fetch failed/)).toBeTruthy();
    // found in review: a face that failed still let you join a call with an empty tile
    expect((screen.getByRole('button', { name: 'Join the call' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('lets the page go while the 3D view is still starting, and stops listening when it goes', async () => {
    let opened: (a: unknown) => void = () => undefined;
    vi.mocked(Avatar.open).mockImplementation(
      () => new Promise((resolve) => (opened = resolve as (a: unknown) => void)),
    );
    vi.spyOn(buddyService, 'info').mockResolvedValue(READY_INFO);
    const { unmount } = render(<BuddyPage />);
    unmount();
    await act(async () => opened(face));
    expect(face.dispose).toHaveBeenCalled(); // opened after the page left: closed at once
    expect(fx.stopped).toContain(false);
    vi.mocked(Avatar.open).mockImplementation(() => new Promise((_, reject) => (opened = reject)));
    const again = render(<BuddyPage />);
    again.unmount();
    await act(async () => opened(new Error('late')));
    expect(screen.queryByText(/could not start/)).toBeNull();
  });

  it('found in review: a call whose sound cannot start says so, and typing is not spoken to it', async () => {
    face.unlockAudio.mockRejectedValue(new Error('audio blocked'));
    replyWith('Typed answer.');
    const join = await joined();
    await act(async () => fireEvent.click(join));
    expect(screen.getByText('The call could not start: audio blocked')).toBeTruthy();
    expect(screen.getByText('Not in a call')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/Type to Buddy/), { target: { value: 'Hello' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(await screen.findByText('Typed answer.')).toBeTruthy();
    expect(fx.synthesized).toEqual([]); // answered in writing, not spoken to a call that never began
    expect(screen.getByText('Not in a call')).toBeTruthy();
  });

  it('found in review: hanging up and joining again at once still listens hands-free', async () => {
    let answerOld: () => void = () => undefined;
    const turn = vi
      .spyOn(buddyService, 'turn')
      .mockImplementationOnce(() => new Promise<void>((resolve) => (answerOld = resolve))) // never hears the abort
      .mockImplementation(async (_id, _said, onEvent) => {
        onEvent({ type: 'reply', text: 'New answer.', cost_usd: 0, total_usd: 0 });
      });
    fx.heard = ['Old question', ''];
    const join = await joined();
    await act(async () => fireEvent.click(join));
    await vi.waitFor(() => expect(turn).toHaveBeenCalledTimes(1)); // the first call's loop waits on its turn
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Hang up' })));
    fx.heard = [''];
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Join the call' })));
    await vi.waitFor(() => expect(fx.listened).toHaveLength(2)); // the new call listens: its loop was not refused
    await act(async () => answerOld());
    expect(fx.synthesized).not.toContain('New answer.'); // the old loop does not carry on into the new call
  });

  it('found in review: leaving the page ends its chat', async () => {
    replyWith('Hi.');
    const end = vi.spyOn(buddyService, 'end').mockResolvedValue(undefined);
    await joined();
    fireEvent.change(screen.getByPlaceholderText(/Type to Buddy/), { target: { value: 'Hello' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(await screen.findByText('Hi.')).toBeTruthy();
    cleanup();
    expect(end).toHaveBeenCalledWith('c1');
    end.mockRejectedValue(new Error('backend gone'));
    await joined();
    cleanup(); // no chat started yet: nothing to end
    expect(end).toHaveBeenCalledTimes(1);
  });

  it('found in review: hanging up mid-reply does not leave Buddy working for ever', async () => {
    vi.spyOn(buddyService, 'turn').mockImplementation(
      (_id, _said, _onEvent, signal) =>
        new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    );
    fx.heard = ['A long question'];
    const join = await joined();
    fireEvent.click(screen.getByLabelText(/Hands-free/));
    await act(async () => fireEvent.click(join));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Talk' })));
    expect(await screen.findByText('Buddy is working…')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Hang up' })));
    expect(screen.queryByText('Buddy is working…')).toBeNull();
    expect(screen.getByText('Buddy did not answer. Try again.')).toBeTruthy();
  });
});

describe('the call without a face', () => {
  it('found in review: a reply with no face to speak it leaves the call waiting, not stuck working', async () => {
    const { renderHook } = await import('@testing-library/react');
    const { useCall } = await import('./useCall');
    vi.mocked(Avatar.open).mockRejectedValue(new Error('no WebGL'));
    const stage = { current: document.createElement('div') };
    const { result } = renderHook(() => useCall(stage, 'ryan'));
    await act(async () => undefined);
    await act(async () => result.current.say('Hi.', { voice: 'en-GB-RyanNeural' }));
    expect(result.current.state).toBe('off'); // not in a call: stays off
    act(() => result.current.setState('thinking'));
    await act(async () => result.current.say('Hi.', { voice: 'en-GB-RyanNeural' }));
    expect(result.current.state).toBe('waiting');
  });

  it('checks the sound: a tone through the voice audio, and what to check when it is not heard', async () => {
    const { renderHook } = await import('@testing-library/react');
    const { useCall } = await import('./useCall');
    vi.mocked(Avatar.open).mockRejectedValue(new Error('no WebGL'));
    const stage = { current: document.createElement('div') };
    const { result } = renderHook(() => useCall(stage, 'ryan'));
    await act(async () => undefined);
    expect(await result.current.soundCheck()).toMatch(/has not started/);
  });
});

describe('choosing where Buddy is heard', () => {
  const output = (deviceId: string, label: string, kind = 'audiooutput') => ({ deviceId, label, kind }) as MediaDeviceInfo;
  let outputs: MediaDeviceInfo[] = [];
  let changed: () => void = () => undefined;
  const devices = {
    enumerateDevices: vi.fn(async () => outputs),
    addEventListener: vi.fn((_: string, f: () => void) => (changed = f)),
    removeEventListener: vi.fn(),
  };
  beforeEach(() => {
    outputs = [output('default', 'Default'), output('epos', 'EPOS PC 7 USB'), output('lg', ''), output('mic', 'Mic', 'audioinput')];
    Object.defineProperty(navigator, 'mediaDevices', { value: devices, configurable: true });
    vi.spyOn(buddyService, 'info').mockResolvedValue({
      configured: true,
      ready: true,
      model: 'm',
      agents: [{ name: 'Buddy', role: 'Buddy', description: '', tools: [], version: '1' }],
      problem: '',
    });
  });
  afterEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
  });

  it('lists the outputs, sends the voice to the one you choose, and remembers it', async () => {
    const { unmount } = render(<BuddyPage />);
    const select = (await screen.findByLabelText('Sound to')) as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.text)).toEqual(["The computer's default", 'EPOS PC 7 USB', 'Output 2']);
    await vi.waitFor(() => expect(face.playTo).toHaveBeenCalledWith(''));
    await act(async () => fireEvent.change(select, { target: { value: 'epos' } }));
    expect(face.playTo).toHaveBeenLastCalledWith('epos');
    expect(localStorage.getItem('buddy.speaker')).toBe('epos');
    outputs = [output('epos', 'EPOS PC 7 USB')]; // the monitor's speakers went away
    await act(async () => changed());
    expect(Array.from(select.options).map((o) => o.text)).toEqual(["The computer's default", 'EPOS PC 7 USB']);
    unmount();
    expect(devices.removeEventListener).toHaveBeenCalledWith('devicechange', changed);
  });

  it('says when the voice cannot move, shows the default for an unplugged output, and works in private mode', async () => {
    localStorage.setItem('buddy.speaker', 'gone');
    face.playTo.mockRejectedValue(new Error('device not found'));
    render(<BuddyPage />);
    const select = (await screen.findByLabelText('Sound to')) as HTMLSelectElement;
    expect(select.value).toBe('');
    expect(await screen.findByText("Buddy's voice could not move to that output: device not found")).toBeTruthy();
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('private mode');
    });
    face.playTo.mockResolvedValue(undefined);
    await act(async () => fireEvent.change(select, { target: { value: 'epos' } }));
    expect(face.playTo).toHaveBeenLastCalledWith('epos');
    expect(screen.queryByText(/could not move/)).toBeNull();
  });

  it('ignores the outputs if the page has gone before they are listed', async () => {
    let answer: (d: MediaDeviceInfo[]) => void = () => undefined;
    devices.enumerateDevices.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const { unmount } = render(<BuddyPage />);
    unmount();
    await act(async () => answer(outputs));
    expect(screen.queryByLabelText('Sound to')).toBeNull();
  });
});

describe('the sound check on the page', () => {
  it('says the audio is on, or that the browser is holding it back', async () => {
    vi.spyOn(buddyService, 'info').mockResolvedValue({
      configured: true,
      ready: true,
      model: 'm',
      agents: [{ name: 'Buddy', role: 'Buddy', description: '', tools: [], version: '1' }],
      problem: '',
    });
    render(<BuddyPage />);
    const check = await screen.findByRole('button', { name: 'Sound check' });
    await vi.waitFor(() => expect((check as HTMLButtonElement).disabled).toBe(false));
    await act(async () => fireEvent.click(check));
    expect(screen.getByText(/A tone just played through Buddy's audio, which is on \(48 kHz\)/)).toBeTruthy();
    face.soundCheck.mockResolvedValue({ state: 'suspended', sampleRate: 48000 });
    await act(async () => fireEvent.click(check));
    expect(screen.getByText(/holding back this page's sound \(audio is suspended\)/)).toBeTruthy();
  });
});
