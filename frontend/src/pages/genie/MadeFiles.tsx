import { fileSize } from '@/lib/format';
import type { GenieFile } from '@/services';

/* What Genie's code made for an answer: pictures shown at full width, everything else as a file to download. */

const PICTURE = /\.(png|jpe?g|gif|webp|svg)$/i; // as PICTURES in the backend's api/genie.py
const kind = (name: string) => (name.includes('.') ? name.split('.').pop()!.slice(0, 4).toUpperCase() : 'FILE');

export function MadeFiles({ files }: { files: GenieFile[] }) {
  return (
    <div className="gn-files">
      {files
        .filter((f) => PICTURE.test(f.name))
        .map((f) => (
          <figure key={f.id}>
            <a href={f.url} target="_blank" rel="noopener noreferrer" title="Open at full size">
              <img src={f.url} alt={f.name} />
            </a>
          </figure>
        ))}
      <div className="gn-downloads">
        {files.map((f) => (
          <a key={f.id} className="gn-file" href={f.url} download={f.name}>
            <span className={`gn-kind ${kind(f.name).toLowerCase()}`} aria-hidden="true">
              {kind(f.name)}
            </span>
            <span>
              <b>{f.name}</b>
              <small>{fileSize(f.size_bytes)} · Download</small>
            </span>
          </a>
        ))}
      </div>
    </div>
  );
}
