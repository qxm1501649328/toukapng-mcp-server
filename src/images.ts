import { fileTypeFromBuffer } from 'file-type';
import { z } from 'zod';
import { type Connection, mediaUrl, readBytes, withFile } from './media.js';

const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
const receipt = z.object({ url: z.string().transform(mediaUrl) });

export async function uploadImage(
  path: string,
  { endpoint, key, signal }: Connection
) {
  const image = await withFile(path, 20, async (file, filename, size) => {
    const bytes = await readBytes(file, size);
    const type = await fileTypeFromBuffer(bytes).catch(() => undefined);
    if (!type || !allowed.has(type.mime))
      throw new Error('Unsupported image. Use JPEG, PNG or WebP.');
    return new File([bytes], filename, { type: type.mime });
  });
  const data = new FormData();
  data.set('file', image);
  const response = await fetch(new URL('/api/mcp/upload', endpoint), {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + key },
    body: data,
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  });
  if (!response.ok)
    throw new Error('Image upload failed (HTTP ' + response.status + ').');
  return receipt.parse(await response.json()).url;
}
