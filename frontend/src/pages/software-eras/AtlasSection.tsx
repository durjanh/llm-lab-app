import { useEffect, useMemo, useRef, useState } from 'react';
import { errorText, n0 } from '@/lib/format';
import { atlasPainter, RELATION_COLOUR, UNSTATED } from './draw';
import { FindBox, Row } from './FindBox';
import { MapCanvas, type MapHandle } from './MapCanvas';
import { atlasOf, lineage, type ModelRow } from './maps';

/* Software 2.0: the atlas of models. Nothing here is guessed: each model's page says what it was made from. */

interface Snapshot {
  taken: string;
  tasks: string[];
  relations: string[];
  alone: number;
  models: ModelRow[];
}
/** Each way of making a model from another: its plural, one of them, and what it means. */
const WORDS: Record<string, [string, string, string]> = {
  finetune: ['Fine-tunes', 'fine-tune', 'trained further on new data'],
  adapter: ['Adapters', 'adapter', 'a small add-on, such as a LoRA, that needs its base'],
  quantized: ['Quantisations', 'quantisation', 'the same model in fewer bits'],
  merge: ['Merges', 'merge', 'the weights of several models combined'],
};

export function AtlasSection() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [selected, setSelected] = useState(-1);
  const [error, setError] = useState('');
  const canvas = useRef<MapHandle>(null);

  useEffect(() => {
    import('./data/models.json?raw')
      .then(({ default: raw }) => setData(JSON.parse(raw) as Snapshot))
      .catch((e) => setError(errorText(e)));
  }, []);
  const atlas = useMemo(() => data && atlasOf(data.models), [data]);
  const painter = useMemo(() => data && atlas && atlasPainter(data.models, data.relations, atlas), [data, atlas]);
  const paint = useMemo(() => painter?.(selected), [painter, selected]);
  const names = useMemo(() => data?.models.map((m) => m[0]) ?? [], [data]);

  const goTo = (i: number) => {
    setSelected(i);
    canvas.current?.goTo(atlas!.at[i], atlas!.family[i] > 60 ? 8 : 24);
  };
  const row = (i: number, note?: string) => <Row key={i} label={names[i]} note={note} onPick={() => goTo(i)} />;

  const chosen = data && selected >= 0 ? data.models[selected] : null;
  const made = (i: number) => WORDS[data!.relations[data!.models[i][4]]]?.[1] ?? 'made';

  return (
    <section className="card">
      <h2>Software 2.0: an atlas of models</h2>
      <p>
        Weights are copied and built on as code is. On Hugging Face most models say which model they were made from, so
        they form families: each burst is one base with everything made from it. The idea is from{' '}
        <a href="https://arxiv.org/abs/2503.10633" target="_blank" rel="noreferrer">
          the Model Atlas paper
        </a>{' '}
        (Horwitz and others, 2025).
      </p>
      {error && <p className="se-bad small">{error}</p>}
      {!data && !error && <p className="small muted">Drawing the atlas…</p>}
      {data && atlas && paint && (
        <>
          <ul className="se-legend small">
            {data.relations.map((r, k) => (
              <li key={r}>
                <i style={{ background: RELATION_COLOUR[r] }} />
                <span>
                  <b>{WORDS[r][0]}</b> ({n0(data.models.filter((m) => m[4] === k).length)}): {WORDS[r][2]}
                </span>
              </li>
            ))}
            <li>
              <i style={{ background: UNSTATED }} />
              <span>
                <b>Bases</b>, or made in a way not stated
              </span>
            </li>
          </ul>
          <div className="se-view">
            <MapCanvas
              ref={canvas}
              at={atlas.at}
              paint={paint}
              onSelect={setSelected}
              label={`Atlas of ${n0(data.models.length)} models in ${n0(atlas.roots.length)} families. Search or use the lists beside it to choose one.`}
            />
            <aside className="se-side small">
              <FindBox
                label="Find a model"
                names={names}
                weight={(i) => data.models[i][1] ?? 0}
                nothing="No model in this snapshot has that name."
                onPick={goTo}
              />
              {chosen ? (
                <>
                  <h3>{chosen[0]}</h3>
                  <p>
                    {[
                      data.tasks[chosen[3]].replaceAll('-', ' '),
                      chosen[1] === null ? 'not in the listings read' : `${n0(chosen[1])} downloads a month`,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                  <p>
                    <a href={`https://huggingface.co/${chosen[0]}`} target="_blank" rel="noreferrer">
                      Open on Hugging Face
                    </a>
                  </p>
                  {atlas.parent[selected] >= 0 && (
                    <>
                      <h4>Where it came from</h4>
                      <ol className="se-list">
                        {lineage(atlas, selected).map((p, k, all) => (
                          <li key={p}>
                            <span className="muted">{made(k ? all[k - 1] : selected)} of</span>{' '}
                            <button onClick={() => goTo(p)}>{names[p]}</button>
                          </li>
                        ))}
                      </ol>
                      {chosen[5].length > 1 && (
                        <p className="muted">Merged from {chosen[5].length} models; the first is shown.</p>
                      )}
                    </>
                  )}
                  <h4>
                    {atlas.family[selected]
                      ? `${n0(atlas.family[selected])} models made from it`
                      : 'Nothing here was made from it'}
                  </h4>
                  <ul className="se-list">
                    {[...atlas.children[selected]]
                      .sort((a, b) => (data.models[b][1] ?? 0) - (data.models[a][1] ?? 0))
                      .slice(0, 8)
                      .map((i) => row(i, made(i)))}
                  </ul>
                </>
              ) : (
                <>
                  <h3>Largest families</h3>
                  <ul className="se-list">{atlas.roots.slice(0, 14).map((i) => row(i, n0(atlas.family[i])))}</ul>
                </>
              )}
            </aside>
          </div>
          <p className="small muted">
            Snapshot of {data.taken}: the most downloaded and most liked models, and up to a thousand more made from
            each of the twelve largest bases, so the biggest families are cut short and the real ones are larger.{' '}
            {n0(data.alone)} with no known relative are not drawn. Who made what from what is stated by each model’s
            author, not checked. Models marked as adult are left out. Where a model sits means nothing beyond its
            family.
          </p>
        </>
      )}
    </section>
  );
}
