import { GitError } from "../errors.js";
import { codeOf, type Git, stderrOf } from "./run.js";

/** Which commit a ref names: the merge base, and the refusal of an ambiguous name. */

/**
 * The commit `base` and `head` both descend from. `git merge-base` exits 1,
 * printing nothing, when there is none; that also happens in a shallow clone
 * whose history stops before the two meet, so the message says which it is.
 */
export async function findMergeBase(
  repo: Git,
  base: string,
  head: string,
): Promise<string> {
  try {
    return (await repo.exec(["merge-base", base, head])).trim();
  } catch (error) {
    if (codeOf(error) !== 1) {
      throw new GitError(`git merge-base failed: ${stderrOf(error)}`);
    }
  }
  const shallow =
    (await repo.run(["rev-parse", "--is-shallow-repository"])).trim() ===
    "true";
  throw new GitError(
    `--merge-base found no common ancestor of '${base}' and '${head}'. ${
      shallow
        ? "This is a shallow clone, so the history stops before they meet: fetch the full history (git fetch --unshallow) and run again."
        : "If part of the history was never fetched, fetch it in full (git fetch --unshallow) and run again; if the two are unrelated, run without --merge-base."
    }`,
  );
}

/** A full object id: git reads it as one before it looks for a ref. */
const OBJECT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;

/** The ref name a revision starts with: `main` for `main~2` and `main^{tree}`. */
function refNameOf(revision: string): string {
  return revision.split(/[~^:]|@\{/)[0] ?? "";
}

/** The refs a short name can mean, in the order git tries them (gitrevisions(7)). */
function candidateRefs(name: string): readonly string[] {
  return [
    `refs/${name}`,
    `refs/tags/${name}`,
    `refs/heads/${name}`,
    `refs/remotes/${name}`,
    `refs/remotes/${name}/HEAD`,
  ];
}

/** "a", "a and b", "a, b and c". */
function listed(names: readonly string[]): string {
  return names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1] ?? ""}`;
}

/** The commit each revision names, or null when one of them names none. */
async function commitsOf(
  repo: Git,
  revisions: readonly string[],
): Promise<readonly string[] | null> {
  try {
    const output = await repo.exec([
      "rev-parse",
      ...revisions.map((revision) => `${revision}^{commit}`),
    ]);
    return output.trim().split("\n");
  } catch {
    return null;
  }
}

/** A name git may read as the start of an object id. */
const SHORT_ID = /^[0-9a-f]{4,}$/i;

/**
 * The commits the objects whose id starts with `prefix` stand for: a
 * commit itself, or what a tag points at. Blobs and trees name no commit.
 */
async function commitsByPrefix(
  repo: Git,
  prefix: string,
): Promise<readonly string[]> {
  let objects: readonly string[];
  try {
    objects = (await repo.exec(["rev-parse", `--disambiguate=${prefix}`]))
      .split("\n")
      .filter((line) => line !== "");
  } catch {
    return [];
  }
  const commits: string[] = [];
  for (const object of objects) {
    const commit = (await commitsOf(repo, [object]))?.[0];
    if (commit !== undefined && !commits.includes(commit)) {
      commits.push(commit);
    }
  }
  return commits;
}

/**
 * Fail when `name` is both the start of a commit id and a ref on another
 * commit. Git takes the ref and says nothing, so whoever can create a
 * branch can make `--base <short id>` mean their own commit.
 */
async function checkShortId(
  repo: Git,
  name: string,
  found: readonly string[],
): Promise<void> {
  if (!SHORT_ID.test(name)) {
    return;
  }
  const refCommits = (await commitsOf(repo, found)) ?? [];
  const others = (await commitsByPrefix(repo, name)).filter(
    (commit) => !refCommits.includes(commit),
  );
  if (others.length > 0) {
    throw new GitError(
      `'${name}' is ambiguous: it is the start of the commit id ${listed(others)}, and it also names ${listed(found)}, which points at another commit. Pass the full commit id or the full ref name.`,
    );
  }
}

/** Why `name` is ambiguous, given the refs of that name and their commits. */
function ambiguity(
  name: string,
  found: readonly string[],
  commits: readonly string[] | null,
): string | null {
  const [resolved, ...targets] = commits ?? [];
  const names = `it names ${listed(found)}`;
  if (commits === null) {
    return `${names}, which do not all point at a commit. Pass one of them in full.`;
  }
  if (targets.some((commit) => commit !== targets[0])) {
    return `${names}, which point at different commits. Pass one of them in full.`;
  }
  // Git also tries the name as a file in its own directory, before any ref.
  return targets[0] === resolved
    ? null
    : `git does not resolve it to ${listed(found)} but to another commit, which a file of that name in the git directory can cause. Pass the full ref name.`;
}

/**
 * Fail when `revision` starts with a short name that more than one ref
 * answers to, on different commits. Git picks the first in its lookup order
 * and only warns on stderr, so whoever can create a ref can swap the
 * commit a name stands for: with a tag called `origin/main`, `--base
 * origin/main` is the tag. The same goes for a short commit id that a
 * branch takes as its name (see `checkShortId`). A full ref name
 * (`refs/...`) and a full commit id are never ambiguous.
 */
export async function checkUnambiguous(
  repo: Git,
  revision: string,
): Promise<void> {
  const name = refNameOf(revision);
  if (name === "" || name.startsWith("refs/") || OBJECT_ID.test(name)) {
    return;
  }
  const candidates = candidateRefs(name);
  // The names are patterns to `for-each-ref`, and one also matches what is
  // below it, so keep the exact names only.
  const existing = new Set(
    (
      await repo.run(["for-each-ref", "--format=%(refname)", ...candidates])
    ).split("\n"),
  );
  const found = candidates.filter((candidate) => existing.has(candidate));
  if (found.length === 0) {
    return;
  }
  await checkShortId(repo, name, found);
  const why = ambiguity(name, found, await commitsOf(repo, [name, ...found]));
  if (why !== null) {
    throw new GitError(`'${name}' is ambiguous: ${why}`);
  }
}
