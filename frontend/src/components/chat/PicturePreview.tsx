import { useLayoutEffect, useRef, useState } from 'react';
import './picture-preview.css';

/** A picture in a chat, waiting to be sent or already sent: small, and large when pressed. The browser's address for
    it lasts as long as it is shown. The box keeps its size from the start, so the chat does not jump. */
export function PicturePreview({ name, picture }: { name: string; picture: Blob }) {
  const [url, setUrl] = useState('');
  const large = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const made = URL.createObjectURL(picture);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [picture]);
  return (
    <span className="picture-preview">
      {url && (
        <>
          <button
            type="button"
            className="pp-small"
            aria-label={`Look at ${name}`}
            onClick={() => large.current?.showModal()}
          >
            <img src={url} alt="" />
          </button>
          {/* A press anywhere closes it. Its keys stay in it, so Escape does not close the chat behind it as well. */}
          <dialog
            ref={large}
            className="pp-large"
            aria-label={name}
            onClick={() => large.current?.close()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <img src={url} alt={name} />
            <button type="button" aria-label="Close the picture">
              ×
            </button>
          </dialog>
        </>
      )}
    </span>
  );
}
