import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { keep, recall } from '@/lib/storage';
import { Avatar } from '../tutor/avatar';
import { avatarLoadProblem } from '../tutor/people';
import { Speech, type VoiceSpec } from '../tutor/speech';
import { spokenSentences } from './call';

const SPEAKER_KEY = 'buddy.speaker';

/** An output Buddy's voice can play through, such as a headset. */
export interface Speaker {
  id: string;
  label: string;
}

/** Where the call is: not joined, Buddy listening to you, Buddy working, Buddy speaking, or waiting for you. */
export type CallState = 'off' | 'listening' | 'thinking' | 'speaking' | 'waiting';

/**
 * The call with Buddy: its 3D face in `stage` (the tutor's TalkingHead, lip-synced from Azure's mouth shapes), your
 * voice heard by Azure Speech, and Buddy's replies spoken sentence by sentence. Interrupting stops Buddy at once.
 */
export function useCall(stage: RefObject<HTMLDivElement | null>, face: string) {
  const avatar = useRef<Avatar | null>(null);
  const speech = useRef<Speech | null>(null);
  const speaking = useRef(0); // which reply is being spoken; interrupting moves it on, so the old one stops
  const [opened, setOpened] = useState(false);
  const [loading, setLoading] = useState<number | null>(0); // share of the face downloaded; null when shown
  const [faceFailed, setFaceFailed] = useState(false); // the chosen face would not load: no call with an empty tile
  const [state, setState] = useState<CallState>('off');
  const [caption, setCaption] = useState(''); // the sentence Buddy is saying
  const [heard, setHeard] = useState(''); // your words, as Azure hears them
  const [problem, setProblem] = useState('');
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [speaker, setSpeaker] = useState(() => recall(SPEAKER_KEY) ?? ''); // '' is the computer's default

  useEffect(() => {
    let alive = true;
    let made: Avatar | null = null;
    speech.current ??= new Speech();
    if (!stage.current) return;
    Avatar.open(stage.current)
      .then((a) => {
        made = a;
        if (!alive) return a.dispose();
        avatar.current = a;
        setOpened(true);
      })
      .catch((err: Error) => {
        if (!alive) return;
        setLoading(null);
        setProblem(`The 3D view could not start: ${err.message}. Try reloading the page.`);
      });
    return () => {
      alive = false;
      speech.current?.stopListening(false);
      made?.dispose();
      avatar.current = null;
    };
  }, [stage]);

  useEffect(() => {
    if (!opened || !avatar.current) return;
    let current = true;
    setLoading(0);
    setFaceFailed(false);
    avatar.current
      .show(face, (share) => current && setLoading(share))
      .then(() => current && setLoading(null))
      .catch((err: Error) => {
        if (!current) return;
        setLoading(null);
        setFaceFailed(true);
        setProblem(avatarLoadProblem(face, err));
      });
    return () => {
      current = false; // a newer choice of face takes over
    };
  }, [opened, face]);

  useEffect(() => {
    const devices = navigator.mediaDevices;
    if (!devices?.enumerateDevices) return;
    let alive = true;
    const list = () =>
      devices.enumerateDevices().then((all) => {
        if (!alive) return;
        const outputs = all.filter((d) => d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default');
        setSpeakers(outputs.map((d, i) => ({ id: d.deviceId, label: d.label || `Output ${i + 1}` })));
      });
    void list();
    devices.addEventListener?.('devicechange', list); // a headset plugged in or out
    return () => {
      alive = false;
      devices.removeEventListener?.('devicechange', list);
    };
  }, []);

  useEffect(() => {
    if (!opened || !avatar.current) return;
    avatar.current
      .playTo(speaker)
      .catch((err: Error) => setProblem(`Buddy's voice could not move to that output: ${err.message}`));
  }, [opened, speaker]);

  /** Plays Buddy's voice through `id` ('' for the computer's default) from now on, and remembers it. */
  const chooseSpeaker = useCallback((id: string) => {
    setProblem('');
    setSpeaker(id);
    keep(SPEAKER_KEY, id);
  }, []);

  /** Starts the call. Browsers play sound only after a click, so this must run from one. */
  const join = useCallback(async () => {
    setProblem('');
    await avatar.current?.unlockAudio();
    speech.current?.prepare();
    avatar.current?.gesture('handup');
    setState('waiting');
  }, []);

  /** Stops Buddy speaking at once, mid-sentence. */
  const interrupt = useCallback(() => {
    speaking.current += 1;
    avatar.current?.stop();
    setCaption('');
  }, []);

  /** Hears what you say, until you pause. Returns the words, or '' when nothing was heard. */
  const listen = useCallback(async (): Promise<string> => {
    interrupt();
    setProblem('');
    setHeard('');
    setState('listening');
    try {
      const h = await speech.current!.listen({ endOnPause: true, onPartial: setHeard, language: 'en-GB' });
      return h.text.trim();
    } catch (err) {
      setProblem(`Listening failed: ${(err as Error).message}`);
      return '';
    } finally {
      setHeard('');
      setState((s) => (s === 'listening' ? 'waiting' : s));
    }
  }, [interrupt]);

  /** Ends listening now, keeping what was heard so far. */
  const stopListening = useCallback(() => speech.current?.stopListening(true), []);

  /** Speaks a reply in `voice`, sentence by sentence; each is made while the one before plays. */
  const say = useCallback(async (text: string, voice: VoiceSpec): Promise<void> => {
    const a = avatar.current;
    if (!a) {
      setState((s) => (s === 'off' ? s : 'waiting')); // no face to speak with: the call goes on, not stuck working
      return;
    }
    const mine = ++speaking.current;
    setState('speaking');
    try {
      for (const sentence of spokenSentences(text)) {
        const spoken = await speech.current!.synthesize(sentence, voice, 1);
        if (mine !== speaking.current) return; // interrupted
        await a.say(spoken, () => mine === speaking.current && setCaption(sentence)); // queued, not yet played
      }
      await a.finished();
    } catch (err) {
      setProblem(`Buddy's voice failed: ${(err as Error).message}`);
    } finally {
      if (mine === speaking.current) {
        setCaption('');
        setState((s) => (s === 'speaking' ? 'waiting' : s));
      }
    }
  }, []);

  /** A test tone through the voice's audio, and what that audio's state is, to find why Buddy cannot be heard. */
  const soundCheck = useCallback(async (): Promise<string> => {
    const a = avatar.current;
    if (!a) return 'The 3D view has not started, so there is no sound to check.';
    const { state, sampleRate } = await a.soundCheck();
    if (state !== 'running') {
      return `The browser is holding back this page's sound (audio is ${state}). Click the page, then try again.`;
    }
    return (
      `A tone just played through Buddy's audio, which is on (${Math.round(sampleRate / 1000)} kHz). ` +
      "If you heard nothing, the sound is stopped outside the page: check the tab is not muted, the site's sound " +
      'setting, and which output your computer is using.'
    );
  }, []);

  /** Ends the call: nothing more is said or heard. */
  const hangUp = useCallback(() => {
    interrupt();
    speech.current?.stopListening(false);
    setState('off');
  }, [interrupt]);

  return {
    state,
    setState,
    loading,
    caption,
    heard,
    problem,
    ready: opened && loading === null && !faceFailed,
    join,
    listen,
    stopListening,
    say,
    interrupt,
    hangUp,
    soundCheck,
    speakers,
    speaker,
    chooseSpeaker,
  };
}
