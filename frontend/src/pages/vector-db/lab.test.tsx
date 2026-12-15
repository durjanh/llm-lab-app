// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { vectorDbService } from '@/services/vectorDbService';
import { IndexLab } from './lab';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const RESULT = {
  questions: 12,
  k: 5,
  half_index: true,
  precision_overlap: 1,
  recall: [
    { ef_search: 1, full: 0.2, full_returned: 1, half: 0.2, half_returned: 1 },
    { ef_search: 40, full: 1, full_returned: 5, half: 1, half_returned: 5 },
  ],
  sizes: { full: 286720, half: 139264 },
};

const show = (onChanged = vi.fn()) =>
  render(<IndexLab collections={['tickets', 'handbook']} initial="tickets" dims={768} onChanged={onChanged} />);

describe('the index lab', () => {
  it('builds the half-precision index, says what it cost, and tells the page to refresh its sizes', async () => {
    const build = vi
      .spyOn(vectorDbService, 'halfIndex')
      .mockResolvedValue({ built: true, ms: 197, bytes: 139264, full_bytes: 286720 });
    const onChanged = vi.fn();
    show(onChanged);
    expect(screen.getByText(/halfvec\(768\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Build the half-precision index' }));
    expect(await screen.findByText('Built in 197 ms: 136 KB, against 280 KB for the full index.')).toBeTruthy();
    expect(build).toHaveBeenCalledWith('build');
    expect(onChanged).toHaveBeenCalled();
  });

  it('says when a build is already running, when there is nothing to index, and when it is dropped', async () => {
    const half = vi
      .spyOn(vectorDbService, 'halfIndex')
      .mockResolvedValueOnce({ built: false, busy: true })
      .mockResolvedValueOnce({ built: false, error: 'There is no chunks_768 table yet: add documents first.' })
      .mockResolvedValueOnce({ dropped: true })
      .mockRejectedValueOnce(new Error('Backend down'));
    show();
    const build = screen.getByRole('button', { name: 'Build the half-precision index' });
    fireEvent.click(build);
    expect(await screen.findByText(/Another build is running/)).toBeTruthy();
    fireEvent.click(build);
    expect(await screen.findByText(/There is no chunks_768 table yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Drop it' }));
    expect(await screen.findByText('The half-precision index is dropped.')).toBeTruthy();
    fireEvent.click(build);
    expect(await screen.findByText('Backend down')).toBeTruthy();
    expect(half.mock.calls.map((c) => c[0])).toEqual(['build', 'build', 'drop', 'build']);
  });

  it('measures recall for the chosen collection and k, with a bar for each precision', async () => {
    const lab = vi.spyOn(vectorDbService, 'indexLab').mockResolvedValue(RESULT);
    const { container } = show();
    fireEvent.change(screen.getByLabelText('Collection to measure'), { target: { value: 'handbook' } });
    fireEvent.change(screen.getByLabelText('Top k to measure'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Measure recall' }));
    expect(await screen.findByText(/12 questions, top 5/)).toBeTruthy();
    expect(lab).toHaveBeenCalledWith('handbook', 10);
    expect(container.querySelectorAll('.vd-recall-bar.full')).toHaveLength(2);
    expect(container.querySelectorAll('.vd-recall-bar.half')).toHaveLength(2);
    await waitFor(() =>
      expect((container.querySelector('.vd-recall-bar.full > div') as HTMLElement).style.width).toBe('20%'),
    );
    expect(container.textContent).toContain('half 136 KB');
  });

  it('shows full precision alone, and says so, before the half-precision index is built', async () => {
    vi.spyOn(vectorDbService, 'indexLab').mockResolvedValue({
      ...RESULT,
      half_index: false,
      recall: [{ ef_search: 1, full: 0.2, full_returned: 1 }],
      sizes: { full: 286720, half: null },
    });
    const { container } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Measure recall' }));
    expect(await screen.findByText(/no half-precision index yet/)).toBeTruthy();
    expect(container.querySelectorAll('.vd-recall-bar.half')).toHaveLength(0);
  });

  it('measures the collection it shows, says when there is nothing to measure, and counts both indexes’ rows', async () => {
    const lab = vi
      .spyOn(vectorDbService, 'indexLab')
      .mockResolvedValueOnce({ ...RESULT, questions: 0, precision_overlap: null, recall: [] })
      .mockResolvedValueOnce(RESULT);
    const { container } = render(
      <IndexLab collections={['tickets', 'faq']} initial="handbook" dims={768} onChanged={vi.fn()} />,
    );
    expect((screen.getByLabelText('Collection to measure') as HTMLSelectElement).value).toBe('tickets');
    fireEvent.click(screen.getByRole('button', { name: 'Measure recall' }));
    expect(
      await screen.findByText('No chunks in collection tickets to measure: add documents or load a sample first.'),
    ).toBeTruthy();
    expect(lab).toHaveBeenCalledWith('tickets', 5); // what the select shows, not the initial name it never held
    fireEvent.click(screen.getByRole('button', { name: 'Measure recall' }));
    expect(await screen.findByText('Rows back (full / half)')).toBeTruthy();
    expect([...container.querySelectorAll('.vd-recall td.num:last-child')].map((td) => td.textContent)).toEqual([
      '1 / 1',
      '5 / 5',
    ]);
  });

  it('says when another measurement is running', async () => {
    vi.spyOn(vectorDbService, 'indexLab').mockResolvedValue({ busy: true } as never);
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Measure recall' }));
    expect(await screen.findByText(/Another measurement is running/)).toBeTruthy();
    expect(screen.queryByText(/No chunks in collection/)).toBeNull();
  });
});
