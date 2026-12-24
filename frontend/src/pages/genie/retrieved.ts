/* When an answer's data was read from the database, in words. */

const clock = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** "today at 14:02", "yesterday at 09:15" or "3 May at 09:15". */
export function when(at: number, now = new Date()): string {
  const d = new Date(at * 1000);
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(d)) / 86_400_000);
  const day =
    days === 0 ? 'today' : days === 1 ? 'yesterday' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
  return `${day} at ${clock(d)}`;
}

/** "just now", "12 minutes ago", or nothing once it is over an hour: the time says enough by then. */
export function ago(at: number, now = new Date()): string {
  const minutes = Math.floor((now.getTime() / 1000 - at) / 60);
  if (minutes < 1) return 'just now';
  return minutes <= 60 ? `${minutes} minute${minutes === 1 ? '' : 's'} ago` : '';
}
