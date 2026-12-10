// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loraService, type LoraAdapter } from '@/services/loraService';
import PublishAdapter from './PublishAdapter';

const adapter = { id: 'abcdef123', model_id: 'org/model' } as LoraAdapter;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PublishAdapter', () => {
  it('shows the message when Hugging Face cannot be asked who is signed in', async () => {
    vi.spyOn(loraService, 'account').mockRejectedValue(new Error('Hub is down'));
    render(<PublishAdapter adapter={adapter} onClose={() => undefined} />);
    expect(await screen.findByText(/Hub is down/)).toBeTruthy();
  });

  it('shows the message when the model card cannot be written', async () => {
    vi.spyOn(loraService, 'account').mockResolvedValue({
      signed_in: true,
      name: 'me',
      sign_in: 'x',
      suggested: 'me/a',
    });
    vi.spyOn(loraService, 'card').mockRejectedValue(new Error('No scores yet'));
    render(<PublishAdapter adapter={adapter} onClose={() => undefined} />);
    await screen.findByText('me');
    const preview = screen.getAllByRole('button').find((b) => /card|preview|write/i.test(b.textContent ?? ''));
    expect(preview).toBeTruthy();
    preview!.click();
    await waitFor(() => expect(screen.getByText(/No scores yet/)).toBeTruthy());
  });
});
