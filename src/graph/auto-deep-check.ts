/**
 * `node auto-deep-check.js '<json>'`: the turn-end auto-deep check
 * (`./auto-deep.ts`, {@link kickAutoDeep}), detached from the Stop hook or the
 * `graft auto-deep --start-if-due` that started it, so neither waits for it.
 *
 * It brings the graph up to date with the turn's edits first (the structural,
 * $0 refresh every query does), so the share of out-of-date summaries counts
 * them, then starts the background `graft build --deep` exactly as a query
 * would when that share has reached the deep-threshold: same lock, same
 * no-retry-after-failure rule. It prints nothing.
 */
import { constants, setPriority } from "node:os";
import { pathToFileURL } from "node:url";
import { deepNoticeFor, type AutoDeepCheckJob } from "./auto-deep.js";
import { ensureFreshChildren, ensureFreshGraph } from "./refresh.js";
import { readWorkspace } from "./workspace-index.js";

export async function main(arg: string): Promise<void> {
  const job = JSON.parse(arg) as AutoDeepCheckJob;
  if (!job || typeof job.root !== "string" || !job.root) return;
  // The person's own work goes first.
  try {
    setPriority(constants.priority.PRIORITY_LOW);
  } catch {
    /* runs at normal priority */
  }
  const children = readWorkspace(job.root, job.contextDir)?.children;
  try {
    if (children) await ensureFreshChildren(job.root, children, { contextDir: job.contextDir });
    else await ensureFreshGraph(job.root, { contextDir: job.contextDir });
  } catch {
    /* checked against the graph as it is */
  }
  deepNoticeFor(job.root, { contextDir: job.contextDir, children, mayStart: true });
}

// Run only when executed directly, not on import.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2] ?? "{}").catch(() => {
    /* nothing to report to: the next query or turn end checks again */
  });
}
