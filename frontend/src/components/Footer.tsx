import { AUTHOR, COPYRIGHT, REPO } from '@/lib/author';

/** The foot of every page: copyright and licence, the designer, their LinkedIn, the source and the version deployed. */
export function Footer() {
  const version = import.meta.env.VITE_LAB_VERSION as string | undefined; // set by tools/deploy-frontend.sh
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
      {version && (
        <>
          {' '}
          · <span title="The version deployed: the date, then which deploy of that day">{version}</span>
        </>
      )}
    </footer>
  );
}
