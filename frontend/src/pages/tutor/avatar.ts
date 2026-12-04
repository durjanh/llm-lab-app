import type { TalkingHead } from '@met4citizen/talkinghead';
import { uploadedAvatar } from './people';
import type { Spoken } from './speech';

/**
 * The 3D tutor, drawn by TalkingHead with three.js. TalkingHead blinks, moves the eyes and head,
 * breathes and changes expression by itself; this wrapper hands it each sentence's audio with the
 * timing of every word and mouth shape, so the lips match the voice.
 *
 * Each voice has its own person. The model files come from TalkingHead's repository and are too
 * large for git: see README.md. Settings for each follow TalkingHead's own siteconfig.js.
 */
export const AVATARS = {
  // Made with Blender and MPFB. CC0: free for any use.
  sonia: { url: '/avatars/mpfb.glb', body: 'F', avatarMood: 'happy', baseline: { eyeBlinkLeft: 0.1, eyeBlinkRight: 0.1 } },
  // Made with Avaturn. Licensed for non-commercial use only.
  ava: {
    url: '/avatars/avaturn.glb',
    body: 'F',
    avatarMood: 'happy',
    retarget: {
      Hips: { y: 0.03 },
      Spine: { y: 0.02 },
      Spine1: { y: 0.02, z: 0.01 },
      Spine2: { y: 0.02, z: 0.01 },
      Neck: { z: 0.02, y: 0.01 },
      Head: { z: 0.02 },
      LeftShoulder: { rx: -0.5 },
      RightShoulder: { rx: -0.5 },
      scaleToHipsLevel: 1.0,
    },
    baseline: { headRotateX: -0.05, eyeBlinkLeft: 0.15, eyeBlinkRight: 0.15 },
  },
  // Made with Avatar SDK. Licensed for non-commercial use only.
  ryan: {
    url: '/avatars/avatarsdk.glb',
    body: 'M',
    avatarMood: 'happy',
    retarget: {
      Neck: { z: -0.01, rx: -0.15 },
      Neck1: { z: -0.01, rx: -0.15 },
      Neck2: { z: -0.01, rx: -0.15 },
      LeftShoulder: { rz: -0.3 },
      RightShoulder: { rz: 0.3 },
      scaleToEyesLevel: 1.0,
      origin: { y: -0.1 },
    },
    baseline: { headRotateX: -0.04, eyeBlinkLeft: 0.05, eyeBlinkRight: 0.05 },
  },
} as const;
// Office clothes: each model's own clothing recoloured, without its printed pattern. Keys are material names.
const OUTFITS: Record<AvatarId, Record<string, string>> = {
  sonia: { 'Human.female_casualsuit01': '#1f2b45' }, // the logo T-shirt becomes a plain navy top
  ava: {}, // already in a blazer
  ryan: { outfit_top: '#2e323b', outfit_bottom: '#1c1f26' }, // a charcoal top and dark trousers
};

// Where the camera sits for each person, so all the faces are framed alike.
const VIEWS: Record<AvatarId, { cameraY: number; cameraDistance: number }> = {
  sonia: { cameraY: 0, cameraDistance: 0 },
  ava: { cameraY: -0.02, cameraDistance: 0.35 },
  ryan: { cameraY: -0.08, cameraDistance: 0.1 },
};
export type AvatarId = keyof typeof AVATARS;

// An uploaded face borrows the corrections of the built-in face made with the same tool: each tool's skeleton stands
// a little differently, and without Ryan's corrections an Avatar SDK face bows its head and looks at the floor.
const LOOKALIKES: Record<string, AvatarId> = { avatarsdk: 'ryan', avaturn: 'ava' };

/** The built-in face whose settings this one uses: itself, or for an uploaded face the one from the same tool. */
function lookalike(who: string): AvatarId | undefined {
  if (who in AVATARS) return who as AvatarId;
  const maker = uploadedAvatar(who)?.face?.maker;
  return maker ? LOOKALIKES[maker] : undefined;
}

/** The settings TalkingHead needs for a built-in avatar, or for one uploaded on the people panel. */
export function avatarConfig(who: string): Record<string, unknown> {
  if (who in AVATARS) return structuredClone(AVATARS[who as AvatarId]) as unknown as Record<string, unknown>;
  const custom = uploadedAvatar(who);
  if (!custom) throw new Error('That person has no avatar file any more.');
  const like = lookalike(who);
  const fixes = like ? structuredClone(AVATARS[like]) : null;
  return {
    url: custom.url,
    body: custom.body,
    avatarMood: 'happy',
    ...(fixes && 'retarget' in fixes ? { retarget: fixes.retarget } : {}),
    ...(fixes && 'baseline' in fixes ? { baseline: fixes.baseline } : {}),
  };
}

/** Where the camera sits for this face, so an uploaded face is framed like the built-in one from its tool. */
export function viewFor(who: string): { cameraY: number; cameraDistance: number } {
  const like = lookalike(who);
  return like ? VIEWS[like] : { cameraY: 0, cameraDistance: 0 };
}

/** The node TalkingHead treats as the whole person: Armature, unless the uploaded file names it otherwise (MetaPerson
 * calls it AvatarRoot). Without it TalkingHead falls back to the whole scene and frames the face wrongly. */
export function rootFor(who: string): string {
  return uploadedAvatar(who)?.face?.root || 'Armature';
}

/** A face as it is now: its key and its file. An uploaded face keeps its key when it is replaced, but its file's URL
 * changes (it carries the upload's time), so a new upload counts as a new face and is loaded. */
export function faceKey(who: string): string {
  const url = who in AVATARS ? AVATARS[who as AvatarId].url : (uploadedAvatar(who)?.url ?? '');
  return `${who}|${url}`;
}

export class Avatar {
  private shown: string | null = null; // faceKey of the face on screen

  private constructor(private readonly head: TalkingHead) {}

  /** Starts TalkingHead in `node`, with no one shown yet: show() loads each face, the first one included, so every
   * face, the first as well, fails and recovers the same way. */
  static async open(node: HTMLElement): Promise<Avatar> {
    const { TalkingHead } = await import('@met4citizen/talkinghead');
    const head = new TalkingHead(node, {
      lipsyncModules: [], // Azure sends the mouth shapes, so TalkingHead's own lip-sync rules are not needed
      lipsyncLang: 'en',
      cameraView: 'head', // close enough to see the lips, eyes, brows and cheeks move
      cameraRotateEnable: false,
      avatarMood: 'happy',
      avatarIdleEyeContact: 0.4,
      avatarSpeakingEyeContact: 0.7,
      avatarSpeakingHeadMove: 0.6,
      modelFPS: 30,
    });
    return new Avatar(head);
  }

  /** Shows another person, for another voice. The scene stays; only the model is replaced. */
  async show(who: string, onProgress: (share: number) => void = () => undefined): Promise<void> {
    if (this.shows(who)) return;
    this.head.stopSpeaking();
    const config = avatarConfig(who); // first, so a face with no file fails before anything changes
    const opt = (this.head as unknown as { opt: { modelRoot: string } }).opt;
    const before = opt.modelRoot;
    opt.modelRoot = rootFor(who);
    try {
      await this.head.showAvatar({ ...config, lipsyncLang: 'en' }, (e) => e.lengthComputable && onProgress(e.loaded / e.total));
    } catch (err) {
      opt.modelRoot = before; // the face still shown keeps its own root
      throw err;
    }
    this.head.setView('head', viewFor(who));
    this.dress(OUTFITS[who as AvatarId] ?? {});
    this.shown = faceKey(who);
  }

  /** Whether this face, as it is now, is the one on screen. */
  shows(who: string): boolean {
    return this.shown === faceKey(who);
  }

  /** Recolours clothing materials by name. The fabric's folds (its normal map) are kept. */
  private dress(outfit: Record<string, string>): void {
    this.head.armature?.traverse((object) => {
      const material = object.material as { name?: string; map?: unknown; color?: { set(c: string): void }; needsUpdate?: boolean } | undefined;
      const colour = object.isMesh && material?.name ? outfit[material.name] : undefined;
      if (!colour || !material?.color) return;
      material.map = null;
      material.color.set(colour);
      material.needsUpdate = true;
    });
  }

  /**
   * Browsers start audio only after a click; call this from one. It never waits more than a moment:
   * without a real click, resume() stays pending, and the lesson must not hang on it.
   */
  async unlockAudio(): Promise<void> {
    if (this.head.audioCtx.state === 'running') return;
    await Promise.race([this.head.audioCtx.resume(), new Promise((resolve) => setTimeout(resolve, 300))]);
  }

  get speaking(): boolean {
    return this.head.isSpeaking;
  }

  /** Queues one sentence; onStart runs as it begins, for the subtitle. Sentences play in the order queued. */
  async say(spoken: Spoken, onStart?: () => void): Promise<void> {
    const audio = await this.head.audioCtx.decodeAudioData(spoken.audio.slice(0));
    if (onStart) this.head.speakMarker(onStart);
    this.head.speakAudio({
      audio,
      words: spoken.words,
      wtimes: spoken.wtimes,
      wdurations: spoken.wdurations,
      visemes: spoken.visemes,
      vtimes: spoken.vtimes,
      vdurations: spoken.vdurations,
    });
  }

  /** Resolves when everything queued so far has been said. */
  finished(): Promise<void> {
    return new Promise((resolve) => this.head.speakMarker(resolve));
  }

  stop(): void {
    this.head.stopSpeaking();
  }

  mood(mood: 'neutral' | 'happy' | 'sad'): void {
    this.head.setMood(mood);
  }

  /** A short gesture: thumbup for praise, handup to say hello, index to point something out. */
  gesture(name: 'thumbup' | 'handup' | 'index' | 'ok' | 'shrug'): void {
    this.head.playGesture(name, 2.5);
  }

  /**
   * Plays a short tone through the same audio the voice uses, after resuming it as a click allows, and says what
   * state that audio is in. Heard, the browser can play the voice; not heard, the problem is outside the page.
   */
  async soundCheck(): Promise<{ state: string; sampleRate: number }> {
    const ctx = this.head.audioCtx;
    await this.unlockAudio();
    const tone = ctx.createOscillator();
    const gain = ctx.createGain();
    tone.frequency.value = 660;
    gain.gain.value = 0.2;
    tone.connect(gain).connect(ctx.destination);
    tone.start();
    tone.stop(ctx.currentTime + 0.4);
    return { state: ctx.state, sampleRate: ctx.sampleRate };
  }

  /**
   * Sends the voice to one output, such as a headset, by its device id; '' is the computer's default. For when the
   * browser plays to an output other than the one in use.
   */
  async playTo(deviceId: string): Promise<void> {
    const ctx = this.head.audioCtx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (ctx.setSinkId) await ctx.setSinkId(deviceId);
    else if (deviceId) throw new Error('this browser cannot choose where sound plays'); // the default needs no choice
  }

  /** Looks at the learner, as when listening. */
  attend(ms = 3000): void {
    this.head.makeEyeContact(ms);
  }

  dispose(): void {
    this.head.stop();
    this.head.dispose();
  }
}
