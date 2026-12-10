// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { statusService } from '@/services/statusService';
import { whiteboardService } from '@/services/whiteboardService';
import WhiteboardPage from './WhiteboardPage';

beforeEach(() => {
  vi.spyOn(whiteboardService, 'info').mockResolvedValue({
    shapes: [],
    guess_model: 'claude-haiku-5-5',
    words: { easy: [], medium: [], hard: [] },
    picture: false,
    picture_styles: [],
    picture_why: '',
  });
  vi.spyOn(statusService, 'status').mockResolvedValue({
    available: true,
    default_model: 'claude-haiku-5-5',
    models: ['claude-haiku-5-5', 'gpt-5.4-mini'],
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the whiteboard page', () => {
  it('lists the models, naming the Azure OpenAI ones, and shows what has been spent', async () => {
    render(<WhiteboardPage />);
    expect(await screen.findByRole('option', { name: 'gpt-5.4-mini (Azure OpenAI)' })).toBeTruthy();
    expect(screen.getByText('Spent here: $0.0000')).toBeTruthy();
  });

  it('shows the server message when the board cannot load its details', async () => {
    vi.spyOn(whiteboardService, 'info').mockRejectedValue(new Error('Whiteboard unavailable'));
    render(<WhiteboardPage />);
    expect(await screen.findByText('Whiteboard unavailable')).toBeTruthy();
  });
});
