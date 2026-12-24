// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type DiversifyMethod, type DiversifyResult, vectorDbService } from '@/services/vectorDbService';
import { describeMethod, Diversify } from './diversify';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const row = (place: number, topic: string) => ({
  place,
  topic,
  content: `## Review ${place}\nAbout ${topic}`,
  similarity: 0.7,
});
const method = (kind: DiversifyMethod['kind'], setting: number | null, topics: string[]): DiversifyMethod => ({
  kind,
  setting,
  topics: new Set(topics).size,
  similarity: 0.7,
  rows: topics.map((t, i) => row(i + 1, t)),
});
const RESULT: DiversifyResult = {
  pool: 37,
  topics: [
    { name: 'Battery', chunks: 14, example: 'Flat after four hours' },
    { name: 'Comfort', chunks: 5, example: 'Too tight' },
  ],
  methods: [
    method('none', null, ['Battery', 'Battery']),
    method('diverse', 0.2, ['Battery', 'Battery']),
    method('diverse', 0.5, ['Battery', 'Comfort']),
    method('balanced', 0.2, ['Battery', 'Comfort']),
    method('mmr', 0.5, ['Battery', 'Comfort']),
  ],
};

const show = (props: Partial<Parameters<typeof Diversify>[0]> = {}) =>
  render(
    <Diversify
      collections={['handbook', 'headphone-reviews']}
      sample="headphone-reviews"
      readers={['Sam (staff)']}
      ready
      onChanged={vi.fn()}
      {...props}
    />,
  );

describe('diversified search', () => {
  it('names each way, with the Azure setting that asks for it and none for MMR', () => {
    expect(describeMethod({ kind: 'none', setting: null }).azure).toBe('{"kind": "none"}');
    expect(describeMethod({ kind: 'diverse', setting: 0.35 })).toMatchObject({
      title: 'Diverse, factor 0.35',
      azure: '{"kind": "diverse", "diversityFactor": 0.35}',
    });
    expect(describeMethod({ kind: 'balanced', setting: 0.2 })).toMatchObject({
      help: 'The nearest and the topic-sampled results (factor 0.2), in turn.',
      azure: '{"kind": "balanced"}',
    });
    expect(describeMethod({ kind: 'mmr', setting: 0.7 })).toMatchObject({ title: 'MMR, weight 0.7', azure: null });
  });

  it('compares the five ways with the settings chosen, and names the topic of every result', async () => {
    const ask = vi.spyOn(vectorDbService, 'diversify').mockResolvedValue(RESULT);
    const { container } = show();
    const pick = (label: string | RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    pick('Question', '  What is wrong?  ');
    pick('Topics', '6');
    pick('Results', '12');
    pick('Read as', 'Sam (staff)');
    pick(/Diversity factor/, '0.8');
    pick(/MMR weight/, '0.3');
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
    expect(await screen.findByText(/Chosen from the 37 nearest chunks, in 2 topics/)).toBeTruthy();
    pick('Question', 'Something else'); // the results still say which question they answer
    expect(screen.getByText(/“What is wrong\?” in headphone-reviews, read as Sam \(staff\)/)).toBeTruthy();
    expect(ask).toHaveBeenCalledWith({
      collection: 'headphone-reviews',
      query: 'What is wrong?',
      k: 12,
      factor: 0.8,
      weight: 0.3,
      groups: 6,
      reader: 'Sam (staff)',
    });
    const ways = [...container.querySelectorAll('.vd-way')] as HTMLElement[];
    expect(ways.map((w) => w.querySelector('h3')?.textContent)).toEqual([
      'Nearest',
      'Diverse, factor 0.2',
      'Diverse, factor 0.5',
      'Balanced',
      'MMR, weight 0.5',
    ]);
    expect(within(ways[0]).getByText('1 topic')).toBeTruthy();
    expect(within(ways[2]).getByText('2 topics')).toBeTruthy();
    expect(within(ways[2]).getByText('Comfort')).toBeTruthy();
    expect(ways[0].querySelector('.vd-way-text')?.textContent).toBe('Review 1\nAbout Battery'); // no heading marks
    expect(within(ways[4]).getByText(/do it in your own code/)).toBeTruthy();
  });

  it('searches each document as a topic, as the server, unless told otherwise', async () => {
    const ask = vi.spyOn(vectorDbService, 'diversify').mockResolvedValue({ ...RESULT, topics: [RESULT.topics[0]] });
    show();
    fireEvent.change(screen.getByLabelText('Collection to search'), { target: { value: 'handbook' } });
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
    expect(await screen.findByText(/With one topic there is nothing to spread/)).toBeTruthy();
    expect(ask.mock.calls[0][0]).toMatchObject({ collection: 'handbook', groups: null, reader: null });
  });

  it('lists as many topics as it has colours for, and counts the rest', async () => {
    const topics = Array.from({ length: 12 }, (_, i) => ({ name: `T-${i}`, chunks: 1, example: 'x' }));
    vi.spyOn(vectorDbService, 'diversify').mockResolvedValue({ ...RESULT, topics });
    const { container } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
    expect(await screen.findByText(/4 more\. With this many small topics/)).toBeTruthy();
    expect(container.querySelectorAll('.vd-topics li')).toHaveLength(9);
  });

  it('says when there is nothing to choose from, and when the search fails', async () => {
    vi.spyOn(vectorDbService, 'diversify')
      .mockResolvedValueOnce({ pool: 0, topics: [], methods: [] })
      .mockRejectedValueOnce(new Error('PostgreSQL did not answer.'));
    show();
    const compare = screen.getByRole('button', { name: 'Compare' });
    fireEvent.click(compare);
    expect(await screen.findByText(/There are no chunks here/)).toBeTruthy();
    fireEvent.click(compare);
    expect(await screen.findByText('PostgreSQL did not answer.')).toBeTruthy();
    expect(screen.queryByText(/There are no chunks here/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: '  ' } });
    expect((compare as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers the sample reviews until they are loaded, then chooses them', async () => {
    const add = vi
      .spyOn(vectorDbService, 'addSamples')
      .mockResolvedValue({ collection: 'headphone-reviews', documents: 7, chunks: 37, embed_ms: 1 });
    const onChanged = vi.fn();
    const { rerender } = show({ collections: ['handbook'], onChanged });
    const select = () => screen.getByLabelText('Collection to search') as HTMLSelectElement;
    expect(select().value).toBe('handbook');
    fireEvent.click(screen.getByRole('button', { name: 'Load the headphone reviews' }));
    await vi.waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(add).toHaveBeenCalledWith('reviews');
    rerender(
      <Diversify
        collections={['handbook', 'headphone-reviews']}
        sample="headphone-reviews"
        readers={[]}
        ready
        onChanged={onChanged}
      />,
    );
    expect(select().value).toBe('headphone-reviews');
    expect(screen.queryByRole('button', { name: 'Load the headphone reviews' })).toBeNull();
  });

  it('explains it without a database, and offers only the sample when nothing is stored', () => {
    const { rerender } = show({ ready: false, collections: [] });
    expect(screen.getByText('The same in Azure AI Search (preview)')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<Diversify collections={[]} sample="headphone-reviews" readers={[]} ready onChanged={vi.fn()} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});
