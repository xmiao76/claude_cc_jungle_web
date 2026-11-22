// True when the module at `metaUrl` is the script Node was started with.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function isMain(metaUrl) {
  if (!process.argv[1]) return false;
  const a = fileURLToPath(metaUrl);
  const b = resolve(process.argv[1]);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}
