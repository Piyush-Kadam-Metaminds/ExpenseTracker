/** Fetches a file from the API and hands it to the browser to save. Throws with the API's message. */
export async function download(path: string, fileName: string): Promise<void> {
  const res = await fetch(`/api${path}`, { credentials: 'same-origin', cache: 'no-store' });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
    throw new Error(body?.message ? [body.message].flat().join('. ') : `The download failed (${res.status})`);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
