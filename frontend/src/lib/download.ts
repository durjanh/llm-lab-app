/** Saves a Blob as a file in the browser. The link is in the page while it is clicked (some browsers ignore a click on a
    detached one), and the object URL is let go a moment later, once the download has started. */
export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
