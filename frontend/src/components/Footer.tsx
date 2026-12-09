import { AUTHOR, COPYRIGHT, REPO } from '@/lib/author';

/** The foot of every page: the copyright and licence, who designed the lab, their LinkedIn profile and the source. */
export function Footer() {
  return (
    <footer className="site-footer">
      © {COPYRIGHT.year} {COPYRIGHT.holder} ·{' '}
      <a href={COPYRIGHT.licence} target="_blank" rel="noreferrer">
        MIT licence
      </a>{' '}
      · LLM Lab, designed by{' '}
      <a href={AUTHOR.linkedin} target="_blank" rel="noreferrer">
        {AUTHOR.name}
      </a>{' '}
      ·{' '}
      <a href={AUTHOR.linkedin} target="_blank" rel="noreferrer">
        LinkedIn
      </a>{' '}
      ·{' '}
      <a href={REPO} target="_blank" rel="noreferrer">
        Source on GitHub
      </a>
    </footer>
  );
}
