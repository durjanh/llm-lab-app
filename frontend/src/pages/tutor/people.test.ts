import { describe, expect, it } from 'vitest';
import { avatarLoadProblem } from './people';

describe('a face that will not load', () => {
  it('points an uploaded face at a new upload, and a built-in one at the README', () => {
    // Found in use: a face made from a photo failed with "Hips not found" and was sent to the README's model files.
    const err = new Error('Avatar object Hips not found');
    expect(avatarLoadProblem('custom:abc123', err)).toMatch(
      /cannot be animated: Avatar object Hips not found\..*Avaturn/,
    );
    // found in review: a file that did not load is not a file that cannot be animated
    expect(avatarLoadProblem('custom:abc123', new Error('fetch failed'))).toBe(
      "This person's face could not load: fetch failed. Try again in a moment.",
    );
    expect(avatarLoadProblem('custom:abc123', new Error('Blend shapes not found'))).toMatch(/cannot be animated/);
    expect(avatarLoadProblem('sonia', err)).toBe(
      'The avatar could not load: Avatar object Hips not found. Are the model files in frontend/public/avatars? See README.md.',
    );
  });
});
