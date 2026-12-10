// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { whiteboardService, type WhiteboardInfo } from '@/services/whiteboardService';
import type { BoardHandle } from './Board';
import { PicturePanel } from './Modes';

const INFO: WhiteboardInfo = {
  shapes: [],
  guess_model: 'claude-haiku-5-5',
  words: { easy: [], medium: [], hard: [] },
  picture: true,
  picture_styles: ['a soft watercolour painting'],
  picture_why: '',
};

const board = (image: string | null) => ({ current: { snapshot: () => image } as unknown as BoardHandle });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the sketch to picture panel', () => {
  it('passes the server message on when the picture cannot be made', async () => {
    vi.spyOn(whiteboardService, 'picture').mockRejectedValue(new Error('The image model is busy.'));
    const onError = vi.fn();
    render(
      <PicturePanel
        board={board('abc')}
        info={INFO}
        picture={null}
        onPicture={vi.fn()}
        onCost={vi.fn()}
        onError={onError}
      />,
    );
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Make it a picture/ })));
    expect(onError).toHaveBeenCalledWith('The image model is busy.');
  });

  it('asks for a drawing first when the board is empty', () => {
    const onError = vi.fn();
    render(
      <PicturePanel
        board={board(null)}
        info={INFO}
        picture={null}
        onPicture={vi.fn()}
        onCost={vi.fn()}
        onError={onError}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Make it a picture/ }));
    expect(onError).toHaveBeenCalledWith('Draw something first.');
  });
});
