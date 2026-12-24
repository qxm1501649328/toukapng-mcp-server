import { constants } from 'node:fs';
import { type FileHandle, open, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Connection = { endpoint: URL; key: string; signal: AbortSignal };
export type Args = Record<string, unknown>;

export function trustedUrl(value: string) {
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (
    !url ||
    url.username ||
    url.password ||
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      ))
  ) {
    throw new Error(
      'Use HTTPS or a local development endpoint without credentials.'
    );
  }
  return url;
}

export function mediaUrl(value: string) {
  if (
    !/^https:\/\//i.test(value) ||
    value.length > 4096 ||
    trustedUrl(value).port
  )
    throw new Error('Use a direct public HTTPS URL.');
  return value;
}

export function isLocalPath(value: string) {
  return (
    /^file:/i.test(value) ||
    /^[a-z]:[\\/]/i.test(value) ||
    !/^[a-z][a-z0-9+.-]*:/i.test(value)
  );
}

export function source(args: Args, fields: string[]): string;
export function source(
  args: Args,
  fields: string[],
  optional: boolean
): string | undefined;
export function source(args: Args, fields: string[], optional = false) {
  const supplied = fields.filter((name) => args[name] !== undefined);
  if (optional && !supplied.length) return;
  const value = args[supplied[0]];
  if (supplied.length !== 1 || typeof value !== 'string' || !value.trim())
    throw new Error('Provide exactly one of ' + fields.join(', ') + '.');
  return value;
}

export async function withFile<T>(
  value: string,
  maxMiB: number,
  read: (file: FileHandle, filename: string, size: number) => Promise<T>
) {
  if (!isLocalPath(value)) throw new Error('Choose a local file path.');
  let path = value;
  if (/^file:/i.test(value)) {
    const url = new URL(value);
    if (url.hostname) throw new Error('Network paths are not supported.');
    path = fileURLToPath(url);
  } else if (value.startsWith('~/')) {
    path = join(homedir(), value.slice(2));
  }
  if (/^[\\/]{2}/.test(path))
    throw new Error('Network paths are not supported.');
  // Avoid opening devices and blocking on FIFOs. Recheck the actual descriptor.
  if (!(await stat(path)).isFile()) throw new Error('Choose a regular file.');
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || !info.size || info.size > maxMiB * 1024 * 1024)
      throw new Error(
        'Choose a nonempty regular file up to ' + maxMiB + ' MiB.'
      );
    return await read(file, basename(path), info.size);
  } finally {
    await file.close();
  }
}

export async function readBytes(file: FileHandle, length: number) {
  const bytes = new Uint8Array(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await file.read(
      bytes,
      offset,
      length - offset,
      offset
    );
    if (!bytesRead) throw new Error('File changed during the read.');
    offset += bytesRead;
  }
  return bytes;
}
