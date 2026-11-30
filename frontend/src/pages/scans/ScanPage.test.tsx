// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scanService } from '@/services/scanService';
import { statusService, type LiveStatus } from '@/services/statusService';
import ScanPage, { CONCERN_HEADLINE, pastedImage } from './ScanPage';

const NOT_READABLE = /Choose a PNG, JPEG or WebP picture/;

beforeEach(() => {
  vi.spyOn(scanService, 'info').mockResolvedValue({
    notice: 'Not a diagnosis.',
    model: 'claude-opus-5-5',
    max_mb: 5,
    accepts: ['image/png'],
    medical_model: 'ai/medgemma:4b',
  });
  vi.spyOn(statusService, 'status').mockResolvedValue({ models: ['claude-opus-5-5'] } as unknown as LiveStatus);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const file = (name: string, type: string) => new File(['x'], name, { type });

describe('taking a scan into the page', () => {
  it('finds the picture in a paste, and nothing in a paste of text', () => {
    const withImage = { files: [file('note.txt', 'text/plain'), file('shot.png', 'image/png')] };
    expect(pastedImage(withImage as unknown as DataTransfer)?.name).toBe('shot.png');
    expect(pastedImage({ files: [file('note.txt', 'text/plain')] } as unknown as DataTransfer)).toBeNull();
    expect(pastedImage(null)).toBeNull();
  });

  it('offers a camera on phones, and sends its photo to the same checks as an upload', async () => {
    render(<ScanPage />);
    await screen.findByText('Not a diagnosis.');
    const camera = screen.getByLabelText('Take a photo of a scan') as HTMLInputElement;
    expect(camera.getAttribute('capture')).toBe('environment');
    expect(camera.getAttribute('accept')).toBe('image/png,image/jpeg,image/webp'); // what the page can read
    fireEvent.change(camera, { target: { files: [file('photo.heic', 'image/heic')] } });
    await screen.findByText(/Choose a PNG, JPEG or WebP picture/); // the same check an upload gets
  });

  it('takes a pasted screenshot, and ignores a paste with no picture in it', async () => {
    render(<ScanPage />);
    await screen.findByText('Not a diagnosis.');
    const paste = (files: File[]) => {
      const event = new Event('paste') as ClipboardEvent;
      Object.defineProperty(event, 'clipboardData', { value: { files } });
      return act(async () => void window.dispatchEvent(event));
    };
    await paste([file('note.txt', 'text/plain')]);
    expect(screen.queryByText(/Choose a PNG, JPEG or WebP picture/)).toBeNull();
    await paste([file('shot.gif', 'image/gif')]);
    await screen.findByText(/Choose a PNG, JPEG or WebP picture/);
  });
});

describe('review findings', () => {
  const pasteOn = (target: EventTarget, files: File[]) => {
    const event = new Event('paste', { bubbles: true }) as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', { value: { files } });
    return act(async () => void target.dispatchEvent(event));
  };

  it('leaves a paste into a text box alone, even when the clipboard also holds a picture', async () => {
    render(<ScanPage />);
    await screen.findByText('Not a diagnosis.');
    const box = document.querySelector('textarea') as HTMLTextAreaElement;
    await pasteOn(box, [file('shot.gif', 'image/gif')]);
    expect(screen.queryByText(NOT_READABLE)).toBeNull(); // the page did not try to take it as the scan
    await pasteOn(document.body, [file('shot.gif', 'image/gif')]);
    await screen.findByText(NOT_READABLE); // outside a text box, it does
  });

  it('takes no new picture while a reading is on its way', async () => {
    let finish: (v: unknown) => void = () => undefined;
    vi.spyOn(scanService, 'read').mockReturnValue(new Promise((resolve) => (finish = resolve)) as never);
    render(<ScanPage />);
    await screen.findByText('Not a diagnosis.');
    // A picture is needed before reading: give the page one through its own state, by a stubbed reader.
    const original = window.FileReader;
    class Reader {
      result = 'data:image/png;base64,AAAA';
      onload: (() => void) | null = null;
      readAsDataURL() {
        setTimeout(() => this.onload?.());
      }
    }
    const OriginalImage = window.Image;
    class Loaded {
      naturalWidth = 10;
      naturalHeight = 10;
      onload: (() => void) | null = null;
      set src(_: string) {
        setTimeout(() => this.onload?.());
      }
    }
    Object.assign(window, { FileReader: Reader, Image: Loaded });
    try {
      fireEvent.change(screen.getByLabelText('Take a photo of a scan'), {
        target: { files: [file('a.png', 'image/png')] },
      });
      await screen.findByText('a.png');
      fireEvent.click(screen.getByRole('button', { name: /Explain|Read/ }));
      expect((screen.getByLabelText('Take a photo of a scan') as HTMLInputElement).disabled).toBe(true);
      await pasteOn(document.body, [file('b.png', 'image/png')]);
      expect(screen.queryByText('b.png')).toBeNull(); // still the first picture
      expect(screen.getByText('a.png')).toBeTruthy();
    } finally {
      Object.assign(window, { FileReader: original, Image: OriginalImage });
      finish({ reading: null, message: 'done', cost_usd: 0, model: 'm', notice: '', tries: 1, urgent_message: '' });
    }
  });
});

describe('the answer to "is it cancer?"', () => {
  it('offers the medical model first, saying what it is', async () => {
    render(<ScanPage />);
    await screen.findByText('Not a diagnosis.');
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options[0]).toBe('ai/medgemma:4b (trained on medical images, local, free)');
    expect(options[1]).toContain('(most capable)');
  });

  it("puts the model's estimate first, with the leading possibility and what confirms it", async () => {
    const reading = {
      is_medical_image: true,
      modality: 'Photograph',
      body_region: 'skin',
      view: 'close-up',
      quality: 'good',
      quality_limits: '',
      observations: [],
      looks_normal: [],
      cannot_tell: ['Depth'],
      possibilities: [],
      concern: {
        level: 'likely',
        leading: 'nodular basal cell carcinoma',
        why: 'A pearly bump with branching vessels.',
      },
      urgency: 'soon',
      urgency_reason: 'Worth a GP visit.',
      questions: ['Should it be biopsied?'],
      summary: 'A raised pearly bump on the face.',
      answer: '',
    };
    vi.spyOn(scanService, 'read').mockResolvedValue({
      reading,
      tries: [{ attempt: 1, problems: [] }],
      cost_usd: 0,
      model: 'ai/medgemma:4b',
      notice: '',
      message: null,
      urgent_message: null,
    } as never);
    const original = { FileReader: window.FileReader, Image: window.Image };
    class Reader {
      result = 'data:image/png;base64,AAAA';
      onload: (() => void) | null = null;
      readAsDataURL() {
        setTimeout(() => this.onload?.());
      }
    }
    class Loaded {
      naturalWidth = 10;
      naturalHeight = 10;
      onload: (() => void) | null = null;
      set src(_: string) {
        setTimeout(() => this.onload?.());
      }
    }
    Object.assign(window, { FileReader: Reader, Image: Loaded });
    try {
      render(<ScanPage />);
      await screen.findByText('Not a diagnosis.');
      fireEvent.change(screen.getByLabelText('Take a photo of a scan'), {
        target: { files: [file('a.png', 'image/png')] },
      });
      await screen.findByText('a.png');
      fireEvent.click(screen.getByRole('button', { name: 'Explain this scan' }));
      const headline = await screen.findByText(CONCERN_HEADLINE.likely);
      const box = headline.closest('.sc-concern') as HTMLElement;
      expect(box.className).toContain('likely');
      expect(box.textContent).toContain('most likely: nodular basal cell carcinoma');
      expect(box.textContent).toContain('only tests such as a biopsy can confirm it');
      expect(box.textContent).toContain('ai/medgemma:4b');
      const ask = vi
        .spyOn(scanService, 'ask')
        .mockResolvedValueOnce({ answer: 'A raised, shiny bump.', marks: [], cost_usd: 0 } as never)
        .mockRejectedValueOnce(new Error('The model went away.'));
      const follow = screen.getByPlaceholderText(/Ask the AI about this scan/) as HTMLTextAreaElement;
      for (const q of ['What does pearly mean?', 'And vessels?']) {
        fireEvent.change(follow, { target: { value: q } });
        await act(async () => void follow.closest('form')?.requestSubmit());
      }
      expect(ask).toHaveBeenCalledTimes(2);
      expect(screen.getByText('A raised, shiny bump.')).toBeTruthy();
      expect(screen.getByText('The model went away.')).toBeTruthy();
    } finally {
      Object.assign(window, original);
    }
  });

  it('has a headline for every level', () => {
    expect(Object.keys(CONCERN_HEADLINE).sort()).toEqual(['cannot_tell', 'likely', 'possible', 'unlikely']);
  });
});

describe('the rest of the page', () => {
  it('says which models run where', async () => {
    vi.spyOn(statusService, 'status').mockResolvedValue({
      models: ['claude-opus-5-5', 'gpt-5', 'ai/qwen3.5'],
    } as unknown as LiveStatus);
    render(<ScanPage />);
    await screen.findByText('Not a diagnosis.');
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toContain('gpt-5 (Azure OpenAI)');
    expect(options).toContain('ai/qwen3.5 (local, free)');
  });

  it('takes a dropped picture through the same checks, and shows where it can be dropped', async () => {
    render(<ScanPage />);
    await screen.findByText('Not a diagnosis.');
    const drop = document.querySelector('.sc-drop') as HTMLElement;
    fireEvent.dragOver(drop);
    expect(drop.className).toContain('over');
    fireEvent.dragLeave(drop);
    expect(drop.className).not.toContain('over');
    fireEvent.drop(drop, { dataTransfer: { files: [file('scan.heic', 'image/heic')] } });
    await screen.findByText(NOT_READABLE);
    expect(drop.className).not.toContain('over');
  });

  it('shows why a reading failed', async () => {
    vi.spyOn(scanService, 'read').mockRejectedValue(new Error('The model is not running.'));
    const original = { FileReader: window.FileReader, Image: window.Image };
    class Reader {
      result = 'data:image/png;base64,AAAA';
      onload: (() => void) | null = null;
      readAsDataURL() {
        setTimeout(() => this.onload?.());
      }
    }
    class Loaded {
      naturalWidth = 10;
      naturalHeight = 10;
      onload: (() => void) | null = null;
      set src(_: string) {
        setTimeout(() => this.onload?.());
      }
    }
    Object.assign(window, { FileReader: Reader, Image: Loaded });
    try {
      render(<ScanPage />);
      await screen.findByText('Not a diagnosis.');
      fireEvent.change(screen.getByLabelText('Take a photo of a scan'), {
        target: { files: [file('a.png', 'image/png')] },
      });
      await screen.findByText('a.png');
      const read = screen.getByRole('button', { name: /Explain|Read/ });
      await act(async () => fireEvent.click(read));
      await screen.findByText('The model is not running.');
    } finally {
      Object.assign(window, original);
    }
  });
});
