// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translateService } from '@/services';
import TranslatePage from './TranslatePage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TranslatePage', () => {
  it('shows what a Translator call cost in dollars', async () => {
    vi.spyOn(translateService, 'info').mockResolvedValue({
      configured: true,
      model: 'claude-haiku-5-5',
      samples: [
        { label: 'one', text: 'Hello there' },
        { label: 'two', text: 'My order is late' },
      ],
      targets: ['es', 'fr'],
      glossary: {},
      price_per_m_chars: 10,
    });
    vi.spyOn(translateService, 'translate').mockResolvedValue({
      translations: [{ to: 'es', text: 'Hola', sentences: 1 }],
      detected: { language: 'en', score: 0.98 },
      glossary_used: [],
      chars_billed: 11,
      ms: 120,
      cost_usd: 0.0002,
      spent_usd: 0.0002,
    });
    vi.spyOn(translateService, 'llm').mockResolvedValue({
      to: 'es',
      text: 'Hola',
      ms: 300,
      tokens: 40,
      cost_usd: 0.05,
    } as never);
    render(<TranslatePage />);
    fireEvent.click(await screen.findByRole('button', { name: /^Translate \(/ }));
    expect(await screen.findByText(/11 characters billed · \$0\.0002/)).toBeTruthy();
    expect(await screen.findByText(/40 tokens · \$0\.05/)).toBeTruthy();
  });
});
