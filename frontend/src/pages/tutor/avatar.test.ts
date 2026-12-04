// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { TutorPersonDto } from '@/services/tutorPeopleService';
import { AVATARS, Avatar, avatarConfig, rootFor, viewFor } from './avatar';
import { setPeople } from './people';

const shown = vi.hoisted(() => ({ calls: [] as { root: string; config: Record<string, unknown>; view: unknown }[] }));

vi.mock('@met4citizen/talkinghead', () => ({
  TalkingHead: class {
    opt = { modelRoot: 'Armature' };
    audioCtx = {
      state: 'suspended',
      sampleRate: 48000,
      currentTime: 1,
      destination: {},
      started: [] as number[],
      async resume() {
        this.state = 'running';
      },
      createOscillator() {
        const ctx = this;
        return {
          frequency: { value: 0 },
          connect: (next: unknown) => next,
          start: () => ctx.started.push(1),
          stop() {},
        };
      },
      createGain() {
        return { gain: { value: 0 }, connect: (next: unknown) => next };
      },
    };
    armature = null;
    private config: Record<string, unknown> = {};
    async showAvatar(config: Record<string, unknown>) {
      if (String(config.url).includes('broken')) throw new Error('fetch failed');
      this.config = config;
    }
    setView(_: string, view: unknown) {
      shown.calls.push({ root: this.opt.modelRoot, config: this.config, view });
    }
    stopSpeaking() {}
  },
}));

function person(id: string, face: TutorPersonDto['face']): TutorPersonDto {
  return {
    id,
    name: id,
    body: 'M',
    avatar: 'custom',
    voice: 'en-GB-ThomasNeural',
    locale: 'en-GB',
    avatar_url: `/${id}.glb`,
    personal: null,
    face,
  };
}

describe('an uploaded face', () => {
  // Found in use: an Avatar SDK face bowed its head and looked at the floor, because it got none of Ryan's corrections.
  setPeople([
    person('sdk', { maker: 'avatarsdk', root: 'AvatarRoot' }),
    person('turn', { maker: 'avaturn', root: 'Armature' }),
    person('other', { maker: 'other', root: '' }),
    person('old', undefined), // listed before faces were described
  ]);

  it('borrows the corrections and framing of the built-in face from the same tool', () => {
    const sdk = avatarConfig('custom:sdk');
    expect(sdk).toMatchObject({
      url: '/sdk.glb',
      body: 'M',
      retarget: AVATARS.ryan.retarget,
      baseline: AVATARS.ryan.baseline,
    });
    expect(sdk.url).toBe('/sdk.glb'); // its own file, not Ryan's
    expect(viewFor('custom:sdk')).toEqual({ cameraY: -0.08, cameraDistance: 0.1 });
    expect(avatarConfig('custom:turn')).toMatchObject({
      retarget: AVATARS.ava.retarget,
      baseline: AVATARS.ava.baseline,
    });
    expect(viewFor('custom:turn')).toEqual({ cameraY: -0.02, cameraDistance: 0.35 });
    for (const who of ['custom:other', 'custom:old']) {
      expect(avatarConfig(who)).toEqual({ url: `/${who.slice(7)}.glb`, body: 'M', avatarMood: 'happy' });
      expect(viewFor(who)).toEqual({ cameraY: 0, cameraDistance: 0 });
    }
    expect(() => avatarConfig('custom:gone')).toThrow('no avatar file');
  });

  it('is loaded from its own root node, which MetaPerson calls AvatarRoot', async () => {
    expect([rootFor('custom:sdk'), rootFor('custom:other'), rootFor('ryan')]).toEqual([
      'AvatarRoot',
      'Armature',
      'Armature',
    ]);
    const avatar = await Avatar.open(document.createElement('div'));
    await avatar.show('custom:sdk');
    await avatar.show('ryan');
    expect(shown.calls[0]).toMatchObject({ root: 'AvatarRoot', view: viewFor('custom:sdk') });
    expect(shown.calls[0].config).toMatchObject({ url: '/sdk.glb', lipsyncLang: 'en' });
    expect(shown.calls[1]).toMatchObject({
      root: 'Armature',
      view: viewFor('ryan'),
      config: { url: '/avatars/avatarsdk.glb' },
    });
  });

  it("keeps the shown face's root when another fails, and loads a face uploaded again", async () => {
    // Found in review: a failed load left the next face's root set, and a re-upload kept the old model on screen.
    shown.calls.length = 0;
    const avatar = await Avatar.open(document.createElement('div'));
    await avatar.show('custom:sdk');
    expect(avatar.shows('custom:sdk')).toBe(true);
    setPeople([
      person('sdk', { maker: 'avatarsdk', root: 'AvatarRoot' }),
      person('broken', { maker: 'other', root: 'Scene' }),
    ]);
    await expect(avatar.show('custom:broken')).rejects.toThrow('fetch failed');
    await avatar.show('ryan');
    expect(shown.calls.at(-1)).toMatchObject({ root: 'Armature' });
    await avatar.show('custom:sdk');
    expect(shown.calls.at(-1)).toMatchObject({ root: 'AvatarRoot' });
    const loads = shown.calls.length;
    await avatar.show('custom:sdk'); // the same face: nothing to do
    expect(shown.calls.length).toBe(loads);
    setPeople([{ ...person('sdk', { maker: 'avatarsdk', root: 'AvatarRoot' }), avatar_url: '/sdk.glb?v=2' }]);
    expect(avatar.shows('custom:sdk')).toBe(false); // uploaded again
    await avatar.show('custom:sdk');
    expect(shown.calls.at(-1)?.config).toMatchObject({ url: '/sdk.glb?v=2' });
  });

  it('plays a test tone through the audio the voice uses, after resuming it', async () => {
    const avatar = await Avatar.open(document.createElement('div'));
    expect(await avatar.soundCheck()).toEqual({ state: 'running', sampleRate: 48000 });
  });

  it('sends the voice to the output you choose, where the browser allows it', async () => {
    const avatar = await Avatar.open(document.createElement('div'));
    const ctx = (avatar as unknown as { head: { audioCtx: Record<string, unknown> } }).head.audioCtx;
    await expect(avatar.playTo('headset')).rejects.toThrow('this browser cannot choose where sound plays');
    await avatar.playTo(''); // the default, which every browser plays to
    const setSinkId = vi.fn(async () => undefined);
    ctx.setSinkId = setSinkId;
    await avatar.playTo('headset');
    expect(setSinkId).toHaveBeenCalledWith('headset');
  });
});
