/* The Bible's content: six Markdown files, each split into its "## " sections. The Bible page shows them, and the
   site search indexes them, so a term the Bible explains finds the page that teaches it. */
import essentials from './content/essentials.md?raw';
import foundations from './content/foundations.md?raw';
import building from './content/building.md?raw';
import azure from './content/azure.md?raw';
import quality from './content/quality.md?raw';
import certification from './content/certification.md?raw';

export interface Section {
  id: string;
  title: string;
  /** The lab page this section is about, when it is about one. */
  route: string | null;
  body: string;
}

export interface Part {
  id: string;
  title: string;
  blurb: string;
  sections: Section[];
}

const SOURCES: [string, string, string, string][] = [
  [
    'essentials',
    'The essentials',
    'The questions that come up whatever the page: sampling, saving tokens, production, running a model locally.',
    essentials,
  ],
  ['foundations', 'Foundations', 'How models are built, trained and run.', foundations],
  ['building', 'Building with LLMs', 'Prompts, retrieval, agents, harnesses and the tools built on them.', building],
  ['azure', 'Building on Azure', 'Foundry, Azure AI services and the agents that use them.', azure],
  ['quality', 'Quality, safety, cost and operations', 'Measuring, guarding and paying for it all.', quality],
  [
    'certification',
    'Certifications and maps',
    'The exam maps, the AI tech stack and the roadmap: what to learn and where the lab practises it.',
    certification,
  ],
];

export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** Splits a Markdown file into its "## " sections, reading the page route from headings like "Title (`/route`)". */
function parse(id: string, text: string): Section[] {
  const out: Section[] = [];
  for (const chunk of text.split(/^## /m).slice(1)) {
    const nl = chunk.indexOf('\n');
    const heading = (nl < 0 ? chunk : chunk.slice(0, nl)).trim();
    const m = heading.match(/^(.*?)\s*\(`(\/[^`]*)`\)$/);
    const title = m ? m[1] : heading;
    out.push({ id: `${id}-${slug(title)}`, title, route: m ? m[2] : null, body: nl < 0 ? '' : chunk.slice(nl + 1) });
  }
  return out;
}

export const PARTS: Part[] = SOURCES.map(([id, title, blurb, text]) => ({
  id,
  title,
  blurb,
  sections: parse(id, text),
}));
