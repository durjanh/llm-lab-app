// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChatComposer, type ChatComposerProps } from './ChatComposer';

/* Files pasted, dropped, picked and removed, on a page that takes them and on one that does not. */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const shot = new File(['x'], 'shot.png', { type: 'image/png' });
const composer = (over: Partial<ChatComposerProps> = {}) => (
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
  />
);
const show = (over: Partial<ChatComposerProps> = {}) => render(composer(over));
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

it('shows an attached picture small, opens it large, and lets go of it when it is removed', () => {
  const made = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:shot');
  const freed = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const pageKeys = vi.fn();
  document.addEventListener('keydown', pageKeys, { once: true });
  const csv = { id: 'a2', name: 'old.csv' };
  const { rerender } = show({ attachments: [{ id: 'a1', name: 'shot.png', picture: shot }, csv] });
  expect(made.mock.calls).toEqual([[shot]]);
  expect(screen.getByText('csv')).toBeTruthy(); // a file that is not a picture keeps its badge
  expect(screen.queryByText('png')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();

  const open = screen.getByRole('button', { name: 'Look at shot.png' });
  expect(open.querySelector('img')?.getAttribute('src')).toBe('blob:shot');
  fireEvent.click(open);
  const large = screen.getByRole('dialog', { name: 'shot.png' });
  expect(screen.getByRole('img', { name: 'shot.png' }).getAttribute('src')).toBe('blob:shot');
  fireEvent.keyDown(large, { key: 'Escape' });
  expect(pageKeys).not.toHaveBeenCalled(); // Escape closes the picture, not the chat behind it
  fireEvent.click(screen.getByRole('button', { name: 'Close the picture' }));
  expect(screen.queryByRole('dialog')).toBeNull();

  expect(freed).not.toHaveBeenCalled();
  rerender(composer({ attachments: [csv] }));
  expect(freed.mock.calls).toEqual([['blob:shot']]);
});

it('shows focus on the whole box, not a second outline inside it, whatever the page does', () => {
  const style = document.createElement('style');
  const css = readFileSync('src/components/chat/chat-composer.css', 'utf8');
  style.textContent = `${css}\n.page-shop :focus-visible { outline: 2px solid red; }`; // the page's own rule, loaded later
  document.head.append(style);
  render(<div className="page-shop">{composer()}</div>);
  const box = screen.getByLabelText('Message');
  box.focus();
  expect(box.matches('.page-shop :focus-visible')).toBe(true);
  expect(getComputedStyle(box).outlineStyle).toBe('none');
  style.remove();
});
