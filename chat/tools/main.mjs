// Is this file the program that was started? Real paths on both sides, so that a link to it starts it too. When it was loaded by
// something that is no file (standard input, node -e), it is not, and its caller goes on.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function isMain(url) {
  try { return realpathSync(fileURLToPath(url)) === realpathSync(process.argv[1]); } catch { return false; }
}
