import { useEffect, useRef, useState } from 'react';
import { Embedder } from '@/lib/embedder';
import { errorText } from '@/lib/format';

/** One run at a time of work that needs MiniLM, for the demos under "Preparing documents for retrieval": it loads the
 *  model if this visit has not, says what is happening, and changes nothing once the page has gone. `work` gets
 *  `alive`, to check before it sets state of its own. A second click while it runs does nothing. */
export function useEmbedderRun() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true; // again after a remount, as React does twice in development
    return () => void (mounted.current = false);
  }, []);
  const alive = () => mounted.current;

  async function run(work: (alive: () => boolean) => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setError('');
    try {
      if (!Embedder.isReady()) {
        setBusy('Downloading MiniLM…');
        await Embedder.load();
      }
      setBusy('Embedding…');
      await work(alive);
    } catch (e) {
      if (alive()) setError(errorText(e));
    } finally {
      running.current = false;
      if (alive()) setBusy(null);
    }
  }
  return { busy, error, run };
}
