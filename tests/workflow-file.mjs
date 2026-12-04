// v357 (owner): the build recipe is created on GitHub as .github/workflows/andriod.yml (the owner's own spelling); older repos have android.yml.
// Every workflow test reads whichever is there, so on GitHub none of them is skipped (the test job fails when a test is skipped).
import fs from 'node:fs';
import path from 'node:path';
export const WF_NAMES = ['andriod.yml', 'android.yml', 'Andriod.yml', 'Android.yml'];
/** the workflow file's full path (the first name that exists), or the android.yml path when there is none */
export function wfFile(root) {
  for (const n of WF_NAMES) { const p = path.join(root, '.github', 'workflows', n); if (fs.existsSync(p)) return p; }
  return path.join(root, '.github', 'workflows', 'android.yml');
}
/** the same, relative to the project root ('.github/workflows/andriod.yml') */
export const wfRel = root => path.relative(root, wfFile(root)).split(path.sep).join('/');
