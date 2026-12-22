import { readdir } from "node:fs/promises";

/**
 * On Windows a filter driver (an antivirus) can rename a file while it is being
 * deleted: for a moment after `rm` has resolved, the folder lists the deleted
 * `<uuid>.json` as `<UUID>.JSON.tmp`, a name nothing here writes and that can no
 * longer be opened (ENOENT). Seen on the target PC in about 1 of 1400 deletions,
 * always gone within 400 ms. The reader never lists such a name (ANSWER_FILE).
 */
const BEING_DELETED = /^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}\.JSON\.tmp$/;

/**
 * Names in a folder ([] when it does not exist), once no deletion is still
 * showing. Anything else left behind, or one of those names that stays, is returned.
 */
export async function filesIn(dir: string): Promise<string[]> {
  for (let attempt = 0; ; attempt++) {
    const names = await readdir(dir).catch(() => [] as string[]);
    if (attempt >= 100 || !names.some((name) => BEING_DELETED.test(name))) return names;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
