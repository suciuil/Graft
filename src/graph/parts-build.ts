/**
 * A repository too big for one map, built as one map per part.
 *
 * `--only-dir` builds one part into the repository's map, replacing the part
 * built before it. "all" (`graft build --all-parts`, or 0 in the list of parts)
 * instead builds every part with its own folder as the root, so each one gets a
 * map of its own (`Src/EBS/ActP` is kept where a build run in that folder keeps
 * it), and writes a `workspace.json` with `kind: "parts"` at the repository's
 * map. Queries run at the repository root then search every part's map, exactly
 * as they do across the repos of a workspace folder (`workspace.ts`).
 *
 * A part that turns out too big for one map itself is split again by the list
 * its own build stops with, and the parts that took its place are listed
 * instead. The index is rewritten after every part built, so a run stopped
 * half-way still leaves the parts built so far searchable.
 */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { contextDirFor, ensureGitignored } from "../context/node-file.js";
import { normalizeExcludeEntry } from "../ingest/fs.js";
import { normalizeTextDir } from "../util/plain-text.js";
import { patchBuildConfig, readBuildConfig, textDirsOf, textExtensionsOf, type BuildConfig } from "../util/state.js";
import { linkParts } from "./parts-link.js";
import { allPartsPlan, GraphTooLargeError } from "./size-guard.js";
import { clearParentGraft, isPartsWorkspace, isSafePart, readWorkspace, writeWorkspace } from "./workspace.js";

/** How many times a part is split again before it is given up on. */
export const MAX_SPLIT_LEVELS = 4;

export interface PartsBuildDeps {
  /** Build one part, its folder the root of its own map. A part too big for one
   * map throws {@link GraphTooLargeError}; any other error fails that part alone. */
  buildPart(dir: string, name: string): Promise<void>;
  log?(line: string): void;
}

export interface PartsBuildOptions {
  /** The `--dir` override of the repository's own map, where the index goes. */
  override?: string;
  /** Parts already listed in the index (a rebuild): kept unless rebuilt, split or gone. */
  keep?: readonly string[];
}

export interface PartsBuildResult {
  /** Parts listed in the index once done, sorted (failed ones too, to retry). */
  listed: string[];
  /** Parts built by this run, in build order. */
  built: string[];
  failed: { part: string; error: string }[];
  /** Too big for one map and not split any further. */
  tooBig: string[];
  /** Folders that no longer exist. */
  gone: string[];
  /** Where the index was written; undefined when no part was built. */
  index?: string;
}

/**
 * The repository's own build settings as they apply to one of its parts: the
 * folder names to include, the exclusions (a name or glob anywhere, a path only
 * when it is inside the part, made relative to it), the submodule and
 * nested-clone choices, and the plain-text choice with its folders re-rooted
 * the same way and its added extensions as they are. Empty when the repository
 * has none of them.
 */
export function partConfig(root: BuildConfig | null, part: string): BuildConfig {
  const out: BuildConfig = {};
  if (!root) return out;
  if (root.includeDirs?.length) out.includeDirs = [...root.includeDirs];
  if (root.excludeDirs?.length) {
    const prefix = `${part}/`;
    const excludes = root.excludeDirs.flatMap((e) => {
      const x = normalizeExcludeEntry(e);
      if (!x.includes("/")) return [x];
      return x.startsWith(prefix) && x.length > prefix.length ? [x.slice(prefix.length)] : [];
    });
    if (excludes.length) out.excludeDirs = excludes;
  }
  if (root.followSubmodules !== undefined) out.followSubmodules = root.followSubmodules;
  if (root.followNestedRepos !== undefined) out.followNestedRepos = root.followNestedRepos;
  if (root.indexText !== undefined) out.indexText = root.indexText;
  if (root.indexText !== undefined || root.indexTextDirs !== undefined) {
    // Text folders re-rooted at the part: none at all, or one holding the whole
    // part, leaves its text unscoped there; one inside it is made relative to it;
    // a part none of them reaches indexes no text. Always written, even as [],
    // because the part's config is patched, not replaced: a list the part kept
    // from an earlier, narrower root scope must not outlive it.
    const dirs = textDirsOf(root);
    const p = normalizeTextDir(part);
    const prefix = `${p}/`;
    let whole = dirs.length === 0;
    const inside: string[] = [];
    for (const d of dirs) {
      if (!p) inside.push(d);
      else if (d === p || prefix.startsWith(`${d}/`)) whole = true;
      else if (d.startsWith(prefix)) inside.push(d.slice(prefix.length));
    }
    out.indexTextDirs = whole ? [] : inside;
    if (!whole && !inside.length) out.indexText = false;
  }
  // The added text extensions apply in every part alike. Always written once the
  // root has the setting, even as [], for the same reason as the folders above.
  if (root.indexTextExtensions !== undefined) out.indexTextExtensions = textExtensionsOf(root);
  return out;
}

/**
 * Build each of `parts` (root-relative folders) into its own map, one after
 * another, and list the ones built in the repository's `workspace.json`. The
 * repository's previous map is removed once the first part is built, since the
 * index replaces it.
 */
export async function buildAllParts(
  root: string,
  parts: readonly string[],
  deps: PartsBuildDeps,
  opts: PartsBuildOptions = {},
): Promise<PartsBuildResult> {
  const log = deps.log ?? (() => {});
  const rootConfig = readBuildConfig(root);
  const listed = new Set((opts.keep ?? []).filter(isSafePart));
  const res: PartsBuildResult = { listed: [], built: [], failed: [], tooBig: [], gone: [] };
  let cleared = isPartsWorkspace(readWorkspace(root, opts.override));
  const record = (): void => {
    if (!cleared) {
      clearParentGraft(root, opts.override);
      cleared = true;
    }
    res.index = writeWorkspace(root, { version: 1, kind: "parts", children: [...listed] }, opts.override);
  };

  const one = async (part: string, level: number): Promise<void> => {
    if (!isSafePart(part)) {
      // The list can come from a committed index: never build outside the repository.
      res.failed.push({ part, error: "not a folder inside the repository" });
      if (listed.delete(part) && cleared) record();
      log(`✗ ${part}: not a folder inside the repository, left out`);
      return;
    }
    const dir = join(root, part);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
      res.gone.push(part);
      if (listed.delete(part) && cleared) record();
      log(`⚠ ${part}/: no such folder any more, left out`);
      return;
    }
    const config = partConfig(rootConfig, part);
    try {
      // Inside the try: a part whose settings file cannot be read fails alone, with
      // the reason, instead of stopping every other part.
      if (Object.keys(config).length > 0) patchBuildConfig(dir, config);
      await deps.buildPart(dir, part);
    } catch (err) {
      if (!(err instanceof GraphTooLargeError)) {
        const error = err instanceof Error ? err.message : String(err);
        res.failed.push({ part, error });
        log(`✗ ${part}/: ${error}`);
        // Listed all the same: queries name it as not built, and the next build here retries it.
        listed.add(part);
        if (cleared) record();
        return;
      }
      const sub = allPartsPlan(err.report).parts;
      if (sub.length === 0 || level >= MAX_SPLIT_LEVELS) {
        res.tooBig.push(part);
        log(`✗ ${part}/: too big for one map, and it has no folders to split it into: left out`);
        return;
      }
      log(`· ${part}/ is too big for one map too: building its ${sub.length} parts instead`);
      if (listed.delete(part) && cleared) record();
      for (const s of sub) await one(`${part}/${s}`, level + 1);
      return;
    }
    res.built.push(part);
    listed.add(part);
    record();
  };

  for (const part of parts) await one(part, 0);
  if (cleared && res.index) ensureGitignored(root, contextDirFor(root, opts.override));
  res.listed = [...listed].sort();
  if (res.index) {
    try {
      const l = linkParts(root, opts.override);
      if (l) {
        if (l.linked > 0) log(`· linked ${l.linked} part${l.linked === 1 ? "" : "s"}: ${l.links} link${l.links === 1 ? "" : "s"} between them`);
        if (l.missing.length && l.linked > 0) {
          log(`⚠ not linked (built by an older graft, or not built): ${l.missing.map((p) => `${p}/`).join(", ")}`);
        }
      }
    } catch (err) {
      log(`⚠ the links between the parts could not be made: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return res;
}
