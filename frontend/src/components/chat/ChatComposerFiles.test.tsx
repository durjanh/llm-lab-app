// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChatComposer, type ChatComposerProps } from './ChatComposer';

/* Files pasted, dropped, picked and removed, on a page that takes them and on one that does not. */

afterEach(cleanup);

const shot = new File(['x'], 'shot.png', { type: 'image/png' });
const show = (over: Partial<ChatComposerProps> = {}) =>
  render(
    <ChatComposer
      text=""
      onText={() => {}}
      onSend={() => true}
      onStop={() => {}}
      running={false}
      models={[{ id: 'm', name: 'M', group: 'G', efforts: [] }]}
      model="m"
      effort=""
      onModel={() => {}}
      {...over}
    />,
  );
const form = () => document.querySelector('form')!;
const paste = (text = '') =>
  fireEvent.paste(screen.getByLabelText('Message'), { clipboardData: { files: [shot], getData: () => text } });

it('takes a pasted, dropped or picked file, and removes one', () => {
  const [onPick, onRemove] = [vi.fn(), vi.fn()];
  show({ onPick, onRemove, attachments: [{ id: 'a1', name: 'old.csv', size: 10 }], maxFiles: 3 } as never);
  paste();
  expect(onPick.mock.calls[0][0][0].name).toBe('shot.png');
  fireEvent.dragOver(form());
  expect(form().className).toContain('drag');
  fireEvent.drop(form(), { dataTransfer: { files: [shot] } });
  expect(form().className).not.toContain('drag');
  expect(onPick).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Remove old.csv' }));
  expect(onRemove).toHaveBeenCalledWith('a1');
  const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
  fireEvent.click(screen.getByRole('button', { name: 'Attach files and settings' }));
  fireEvent.click(screen.getByRole('menuitem', { name: /Attach files/ }));
  expect(click).toHaveBeenCalled(); // the browser's own file picker
  click.mockRestore();
});

it('ignores files on a page that takes none', () => {
  show();
  paste();
  fireEvent.dragOver(form());
  expect(form().className).not.toContain('drag');
  fireEvent.drop(form(), { dataTransfer: { files: [shot] } });
  expect(screen.queryByRole('button', { name: /Attach/ })).toBeNull();
});
