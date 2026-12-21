import { useEffect, useMemo, useRef, useState } from 'react';
import { errorText, n0, pct, usd } from '@/lib/format';
import { codeGraphService } from '@/services/codeGraphService';
import { softwareErasService } from '@/services/softwareErasService';
import { paintCode } from './draw';
import { FindBox, Row } from './FindBox';
import { MapCanvas, type MapHandle } from './MapCanvas';
import { codeMap, filePlaces, isPrompted, repoPlaces, type Link, type Place, type RepoRow } from './maps';

/* Software 1.0: a map of code. The GitHub snapshot comes with the page; this lab's own code comes from the backend. */

type Source = 'github' | 'lab';
interface Data {
  source: Source;
  places: Place[];
  links?: Link[];
  taken?: string;
}
const MOST_NAMED = 80; // what one request may ask for; they are in order of size, so the smallest keep their topics
const DETAIL = [
  [1, 'fewer, larger'],
  [2, 'a balance'],
  [4, 'more, smaller'],
] as const;

async function load(source: Source): Promise<Data> {
  if (source === 'github') {
    const { default: raw } = await import('./data/github.json?raw');
    const { taken, repos } = JSON.parse(raw) as { taken: string; repos: RepoRow[] };
    return { source, places: repoPlaces(repos), taken };
  }
  const made = await codeGraphService.analyseLab();
  return { source, ...filePlaces(await codeGraphService.graph(made.id)) };
}

export function CodeMapSection({ model }: { model: string }) {
  const [source, setSource] = useState<Source>('github');
  const [data, setData] = useState<Data | null>(null);
  const [detail, setDetail] = useState(2);
  const [gold, setGold] = useState(false);
  // Both belong to the map they were made on: a new map has new countries, so they stop applying by themselves.
  const [picked, setPicked] = useState<{ map: unknown; i: number } | null>(null);
  const [named, setNamed] = useState<{ map: unknown; names: string[]; cost: number } | null>(null);
  const [naming, setNaming] = useState(false);
  const [error, setError] = useState('');
  const canvas = useRef<MapHandle>(null);

  useEffect(() => {
    let live = true;
    setData(null);
    setError('');
    load(source)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [source]);

  const map = useMemo(() => data && codeMap(data.places, detail, data.links), [data, detail]);
  const chosen = picked && picked.map === map ? picked.i : -1;
  const given = named && named.map === map ? named : null;
  const select = (i: number) => setPicked({ map, i });

  const github = data?.source === 'github'; // projects with stars and topics, not this lab's files
  const prompted = useMemo(() => (github && map ? map.places.map((p) => isPrompted(p.tags)) : null), [github, map]);
  const placeNames = useMemo(() => map?.places.map((p) => p.name) ?? [], [map]);
  const names = useMemo(
    () => map?.countries.map((c, i) => given?.names[i] ?? (c.label || map.places[c.places[0]].name)),
    [map, given],
  );
  const paint = useMemo(
    () => map && names && paintCode(map, { names, selected: chosen, gold: gold ? prompted : null }),
    [map, names, chosen, gold, prompted],
  );
  const shares = useMemo(() => {
    if (!map || !prompted) return [];
    return map.countries
      .map((c, i) => ({ i, n: c.places.filter((p) => prompted[p]).length, of: c.places.length }))
      .filter((s) => s.n)
      .sort((a, b) => b.n - a.n);
  }, [map, prompted]);

  const goTo = (i: number) => {
    select(i);
    canvas.current?.goTo(map!.at[i], 26);
  };
  async function nameThem() {
    setNaming(true);
    setError('');
    try {
      const got = await softwareErasService.names(
        map!.countries.slice(0, MOST_NAMED).map((c) => ({
          topics: c.tags.length ? c.tags : ['code'],
          places: c.places.slice(0, 6).map((p) => map!.places[p].name.slice(-120)),
        })),
        model,
      );
      setNamed({ map, names: got.names, cost: got.cost_usd });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setNaming(false);
    }
  }

  const place = map && chosen >= 0 ? map.places[chosen] : null;
  const beside =
    map && place
      ? map.links
          .filter(([a, b]) => a === chosen || b === chosen)
          .map(([a, b, w]): [number, number] => [a === chosen ? b : a, w])
          .sort((a, b) => b[1] - a[1])
          .slice(0, 8)
      : [];

  return (
    <section className="card">
      <h2>Software 1.0: a map of code</h2>
      <p>
        Each patch of land is one project, and each country is a group of projects that have much in common. The idea is
        Andrei Kashcha’s{' '}
        <a href="https://github.com/anvaka/map-of-github" target="_blank" rel="noreferrer">
          Map of GitHub
        </a>
        , which places 690,000 repositories by who starred them. This one places the most starred 3,000 by the topics
        they list, so it needs no one’s account, and it is worked out in your browser each time.
      </p>
      <div className="se-row">
        <label className="small">
          Map of{' '}
          <select value={source} onChange={(e) => setSource(e.target.value as Source)}>
            <option value="github">GitHub’s most starred</option>
            <option value="lab">this lab’s own code</option>
          </select>
        </label>
        <label className="small">
          Countries{' '}
          <select value={detail} onChange={(e) => setDetail(Number(e.target.value))}>
            {DETAIL.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn small"
          onClick={() => void nameThem()}
          disabled={!map?.countries.length || naming || !model}
        >
          {naming ? 'Naming…' : 'Name the countries with a model'}
        </button>
        {given && <span className="small muted">Named for {usd(given.cost)}</span>}
        {prompted && (
          <label className="small se-gold">
            <input type="checkbox" checked={gold} onChange={(e) => setGold(e.target.checked)} /> Light up Software 3.0
          </label>
        )}
      </div>
      {error && <p className="se-bad small">{error}</p>}
      {!map && !error && <p className="small muted">Drawing the map…</p>}
      {map && !map.countries.length && (
        <p className="small">Nothing here is joined closely enough to make a country. Try fewer, larger countries.</p>
      )}
      {map && map.countries.length > 0 && paint && names && (
        <>
          <div className="se-view">
            <MapCanvas
              ref={canvas}
              at={map.at}
              paint={paint}
              onSelect={select}
              label={`Map of ${n0(map.places.length)} projects in ${map.countries.length} countries. Search or use the lists beside it to choose one.`}
            />
            <aside className="se-side small">
              <FindBox
                label="Find a project"
                names={placeNames}
                weight={(i) => map.places[i].weight}
                nothing="Nothing on this map has that name."
                onPick={goTo}
              />
              {place ? (
                <>
                  <h3>{place.name}</h3>
                  <p>{place.about}</p>
                  <p className="muted">
                    {github && <>{n0(place.weight)} stars, </>}in {names[map.countryOf[chosen]]}
                  </p>
                  {place.url && (
                    <p>
                      <a href={place.url} target="_blank" rel="noreferrer">
                        Open on GitHub
                      </a>
                    </p>
                  )}
                  <h4>{github ? 'Most alike' : 'Uses or used by'}</h4>
                  <ul className="se-list">
                    {beside.map(([i, w]) => (
                      <Row
                        key={i}
                        label={map.places[i].name}
                        note={
                          github
                            ? `${pct(w)}: ${map.places[i].tags
                                .filter((t) => place.tags.includes(t))
                                .slice(0, 4)
                                .join(', ')}`
                            : `${w} link${w === 1 ? '' : 's'}`
                        }
                        onPick={() => goTo(i)}
                      />
                    ))}
                  </ul>
                </>
              ) : gold && prompted ? (
                <>
                  <h3>Where Software 3.0 has reached</h3>
                  <p>
                    {n0(prompted.filter(Boolean).length)} of {n0(map.places.length)} projects list a topic about
                    language models, prompts or agents, in {shares.length} of {map.countries.length} countries.
                  </p>
                  <ul className="se-list">
                    {shares.slice(0, 12).map((s) => (
                      <Row
                        key={s.i}
                        label={names[s.i]}
                        note={`${s.n} of ${s.of}`}
                        onPick={() => canvas.current?.goTo(map.countries[s.i], 12)}
                      />
                    ))}
                  </ul>
                </>
              ) : (
                <>
                  <h3>
                    {map.countries.length} {map.countries.length === 1 ? 'country' : 'countries'},{' '}
                    {n0(map.places.length)} projects
                  </h3>
                  <p className="muted">
                    Choose a country, or click the map. Zoom in to see the projects and their links.
                  </p>
                  <ul className="se-list">
                    {map.countries.slice(0, 14).map((c, i) => (
                      <Row
                        key={i}
                        label={names[i]}
                        note={String(c.places.length)}
                        onPick={() => canvas.current?.goTo(c, 12)}
                      />
                    ))}
                  </ul>
                </>
              )}
            </aside>
          </div>
          <p className="small muted">
            {data?.taken ? `Snapshot of ${data.taken}. ` : 'Read from the files on this machine just now. '}
            {n0(map.left)} more are left out: they share too little with any others to be placed.
          </p>
          <details className="small">
            <summary>How the map is made</summary>
            <ol>
              <li>
                <b>Compare.</b>{' '}
                {!github
                  ? 'Two files are joined when one imports or calls the other.'
                  : 'Two projects are as alike as the topics they share, over all the topics either lists (Jaccard similarity). Each is joined to the eight most like it, if they share at least two topics.'}
              </li>
              <li>
                <b>Find the countries.</b> Louvain community detection groups projects with more links among themselves
                than chance would give. The original uses Leiden, a later version of the same idea.
              </li>
              <li>
                <b>Lay out each country.</b> Projects push each other apart and links pull them together until they
                settle.
              </li>
              <li>
                <b>Place the countries.</b> Largest first, each beside those it shares most links with. Distance between
                countries is only a hint.
              </li>
              <li>
                <b>Draw the land.</b> Every block belongs to the nearest project within reach. That gives the borders
                and the coasts; nobody drew them.
              </li>
              <li>
                <b>Name them.</b> At first by the two topics that set each apart. As with the original, a model can give
                them names.
              </li>
            </ol>
          </details>
        </>
      )}
    </section>
  );
}
