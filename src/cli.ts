#!/usr/bin/env node
/**
 * The `trail` CLI, also run as `graft`, its old name. Commands: build, ask,
 * check, viz, mcp, callers, skeleton, grep, map, init. Git is the sync: commit
 * graft/ and a clone has the graph. A workspace parent (≥2 git children)
 * federates query commands across children.
 *
 * Both names run this file. Under `graft` every command keeps its old name and
 * meaning; under `trail` the layout changes (see `TRAIL` below and brand.ts).
 */
import { spawnSync } from "node:child_process";
import "dotenv/config";
import { Command, Option } from "commander";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Graft } from "./engine.js";
import { resolveConfig, type EngineConfig } from "./ai/providers.js";
import { llmProblems, printLlmFailureHints } from "./ai/llm-hints.js";
import { ensureLlmAuth, resolveEndpointConflict, type LlmChanges, type LlmGuardDeps } from "./ai/llm-auth.js";
import {
  applySavedSettings,
  runEffortCommand,
  runSettingCommand,
  terminalPrompter,
  userEnvStore,
  type SettingDeps,
  type SettingOptions,
} from "./ai/llm-settings.js";
import { startProgressLine } from "./util/progress-line.js";
import { chooseDatabricksDeepModel } from "./ai/databricks-setup.js";
import { detectDeepDefaultModel } from "./ai/deep-default-model.js";
import { DATABRICKS_BASE_URL, databricksTokenHint, type DatabricksListing } from "./ai/llm/databricks.js";
import type { ProviderKind } from "./ai/llm/factory.js";
import { formatCheckReport } from "./context/check.js";
import { formatGraphCheckReport } from "./graph/check.js";
import { buildGraphIfMissing, runInit } from "./claude/init.js";
import { statuslineWanted } from "./claude/settings-merge.js";
import { runHostsInit } from "./hosts/init.js";
import { kiloRuleRel } from "./hosts/kilo.js";
import { formatModelPrices, readHostModels } from "./hosts/models.js";
import { listRate } from "./context/price.js";
import {
  catalogPrice,
  priceCatalogPath,
  priceCatalogStatus,
  priceUpdateNotice,
  updatePriceCatalog,
} from "./context/price-catalog.js";
import { autoPricesState, withAutoPrices } from "./context/price-auto-update.js";
import { hostModelFor } from "./hosts/host-model.js";
import { CODEX_COPY, codexStatusLines, codexTrustLine } from "./hosts/codex-trust.js";
import { hostIds, hostWiringName } from "./hosts/registry.js";
import { agentList, autoSelection, autoSummary } from "./hosts/auto.js";
import { checkoutRoot, ensureRepoHome, keepsNotes, noteCount, rememberRepo, repoName, repoPlace, shownPath } from "./notes/home.js";
import { asksForTrail, brand, cmd, graftNotice, PACKAGE_FOR, setBrand, strandedRepoNotice, tag, trailOnPath } from "./brand.js";
import { branchDiff } from "./cloud/diff.js";
import { openBrowser } from "./util/browser.js";
import { committedAtBase, learningsAtBase, teammateEdits, withBaseLearnings } from "./check/learning-edits.js";
import { CACHE_DIR, contextDirFor } from "./context/node-file.js";
import { loadGraphCached } from "./graph/load.js";
import { combinedStaleness, deepRebuildDue, deepStalenessFor, ensureFreshChildren, ensureFreshGraph, formatStalenessReport, initDeepSuggestion, refreshLinks, refreshNote, stalenessReport, summaryStaleness } from "./graph/refresh.js";
import { federateSkeleton, isPartsWorkspace, isWorkspaceBuildRoot, readWorkspace, removeWorkspace } from "./graph/workspace.js";
import { NOT_GIT_LINE, NOT_GIT_PAIR_REFUSAL, homeFolderRefusal, isGitWorkTree } from "./init-guard.js";
import { hasGraftIndex, nearestGraftRoot } from "./graph/root.js";
import { claimedByParser, listSourceFiles, unsupportedExtensions, supportedExtensions, useTextExtensions } from "./graph/source-files.js";
import { diagnoseEmptyBuild, formatEmptyBuild } from "./graph/empty-build.js";
import { allPartsPlan, formatTooLarge, GRAPH_TOO_LARGE_EXIT, GraphTooLargeError, mb, type TooLargeReport } from "./graph/size-guard.js";
import { buildAllParts, type PartsBuildResult } from "./graph/parts-build.js";
import { BIG_REPO_FILES, HEAP_RAISED_ENV, heapArgs, relaunchWithBigHeap } from "./util/heap.js";
import { normalizeExcludeEntry } from "./ingest/fs.js";
import {
  CONFIG_APPLY_NOTE,
  addDirEntries,
  clearDirEntries,
  dirEntryNote,
  dirProblem,
  excludeDirProblem,
  formatConfigList,
  includeDirProblem,
  indexTextDirProblem,
  normalizeDirEntry,
  parseOnOff,
  readDirList,
  readFlag,
  removeDirEntries,
  textExtensionNote,
  writeFlag,
  type DirListKey,
  type FlagKey,
} from "./config-cli.js";
import { discoverWorkspaceChildren } from "./graph/scopes.js";
import {
  runWorkspaceAsk,
  runWorkspaceBuild,
  runWorkspaceCallers,
  runWorkspaceCheck,
  runWorkspaceGrep,
  runWorkspaceMap,
} from "./graph/workspace-cli.js";
import { formatInitEpilogue } from "./cli-epilogue.js";
import { planInit, selectedWrites } from "./hosts/plan.js";
import { planRetract, runRetract, changed, type Retraction } from "./hosts/retract.js";
import { compactWrites, formatNonInteractiveHelp, formatPlan, runPicker } from "./cli-picker.js";
import { describeCodeWorkspaces, findCodeWorkspaces, promptCodeWorkspace, readCodeWorkspaceFolders } from "./hosts/code-workspace.js";
import { buildGraphWithProgress } from "./claude/build-progress.js";
import { installBrainsServer, installCursorBrainsServer, removeBrainsServer, removeCursorBrainsServer } from "./hosts/claude-global.js";
import { upsertCodexToml } from "./hosts/mcp-config.js";
import { homedir } from "node:os";
import { formatVersionReport, getNpmViewVersion, npmInstallLine, readCurrentVersion, readPackageName, resolvePackageJsonPath, upgradeDisabledMessage } from "./cli-meta.js";
import { ABOUT_TARGETS, FORK_HOMEPAGE_URL, ISSUES_URL, PROJECT_URL, fileUri, findChangelog, formatAbout, openLocalFile, parseAboutTarget } from "./about.js";
import { armReportHint, noteFailureForReport, reportHintApplies } from "./report-hint.js";
import { nativeFallbackNotice } from "./graph/native.js";
import {
  DEFAULT_DEEP_STALE_THRESHOLD,
  buildConfigPath,
  ensureDefaultBuildConfig,
  globalSettingsPath,
  isValidDeepStaleThreshold,
  lockHeldByOther,
  missingBuildConfigPath,
  patchBuildConfig,
  patchGlobalSettings,
  readBuildConfig,
  readAutoDeep,
  readDeepStaleThreshold,
  readGlobalSettings,
  readTextScope,
  resolveAutoDeep,
  resolveDeepStaleThreshold,
  settingsWarnings,
  textExtensionsOf,
  UnreadableSettingsError,
  type BuildConfig,
} from "./util/state.js";
import { isPlainTextPath, plainTextExtensions } from "./util/plain-text.js";
import { textFileLoad } from "./graph/text.js";
import {
  AUTO_DEEP_CHILD_ENV,
  autoDeepDue,
  autoDeepLockHeld,
  autoDeepPaths,
  clearAutoDeepFailure,
  deepNoticeFor,
  kickAutoDeep,
  readAutoDeepStatus,
} from "./graph/auto-deep.js";
import { normalizePathPrefix } from "./util/paths.js";
import { isOutside } from "./context/profile-store.js";
import {
  API_GROUP_TITLE,
  argumentTerm,
  choices,
  ENV_GROUPS,
  ENV_VARS,
  runEnvGet,
  runEnvList,
  runEnvSet,
  runEnvUnset,
  runVarCommand,
  type EnvDeps,
} from "./env-cli.js";
import { runLocationCommand } from "./context/store-location.js";
import { storeLocationAdvice } from "./context/store-space.js";
import { latestSession, liveClaudeSession, formatSessionStats, sessionInputRate, sessionPricing } from "./claude/session-metrics.js";
import { readRepoRegistry, registerDiscovered, repoRegistryPath } from "./claude/repo-registry.js";
import { knownFolders } from "./hosts/known-folders.js";
import { aggregateAllSavings, aggregateSavings, currentModel, formatAllSavingsReport, formatSavingsReport, isPeriod, readLedger, recordSavedTokens, registerExistingLedger, setAgentModel, setHostModel } from "./claude/ledger.js";
import { listSessionIds, readSession, sessionDir } from "./claude/state.js";
import { costLabel, listNotes, noteName, notePlace, noteTargets, readingTokens, commitLines, PERSONAL_SAVED_LINE, PR_SPEEDUP, SECTIONS, tokensWorthSaying, sectionLead, shortDate, tokensLabel, writeNote, type Note, mentionedFiles } from "./notes/notes.js";
import { aboutTerms, currentSessionCost } from "./notes/session-cost.js";
import { flatLine, unmarkedWords } from "./notes/flatten.js";
import { beginLookBack, finishLookBack, type FoundSkill } from "./init/run.js";
import { keepCommand } from "./init/keep.js";
import { recordInit, snapInit } from "./init/install-paths.js";
import { finishPair, PairRun, validPairCode } from "./cloud/pair.js";
import { currentBranch, noteAuthor, teammatesOn } from "./notes/git-facts.js";
import { listSkills } from "./skills/skills.js";
import { registerSkillCommands } from "./skills/cli-skills.js";
import { gateNote, namesRepoSymbol, symbolCandidates, trackedFiles } from "./notes/note-gate.js";
import { recordLookup } from "./cloud/lookup-activity.js";
import { clearPending, cloudLines, loginLines, loginLink, sessionKey, startWaiting, WAIT_MS, waitForConnect } from "./cloud/nudge.js";
import { teamWorkspace } from "./cloud/team-file.js";
import { addRepo, claimLoginCode, clearCloud, CLOUD_DISABLED, cloudEnabled, cloudForRepo, cloudIn, failPair, fetchMe, fetchTeam, isError, readCloud, readClouds, sameWorkspace, serverUrl, trailUrl, useServer, writeCloud, type Cloud, type Me, type SetupFailure } from "./cloud/workspace.js";
import {
  claimConnectCode,
  connectAgain,
  offlineLine,
  learningsSummary,
  machineName,
  normalizeCode,
  OnboardingReporter,
  repoRef,
  teammatesChecked,
  teammatesFromGit,
  tokensOnOneLookup,
} from "./cloud/onboarding.js";
import { dropActivity, inWorkspace, maybeSyncInBackground, recordActivity, runSyncChild, syncRepo, syncWorkspaceRepos, workspaceLearnings } from "./cloud/workspace-sync.js";
import type { CheckResult } from "./check/types.js";
import { checkLocally } from "./check/local-check.js";
import { findLearning, learningFileName, liveLearnings } from "./notes/learning-fields.js";
import { savedIdLine } from "./notes/replace.js";
import { ALWAYS_FOLLOW, isAlwaysFollow } from "./notes/units.js";
import { alwaysFollowBacked } from "./notes/always-follow-gate.js";
import { formatOverlap, maybeRefreshBranches, overlapsWith, pushedWhen, readBranchCache, refreshBranches } from "./notes/branches.js";
import { ensureRepoTrail, LEARNINGS_DIR } from "./notes/repo-trail.js";
import type { AskResult } from "./ask/ask.js";
import { claimedSummary, setClaimListener, setCompactNudge, setDeepDue, setInitDue, setModelTable, setPricing, setRepoRoot, setTurnModels, stderrSavingsCopy, tallyWarnings } from "./context/savings.js";
import { calledRecently, formatLastCalls, lastTurnCallsBy, readRecentCalls, recordRecentCall, summedTally, turnModels } from "./context/recent-calls.js";
import { callerKey } from "./context/caller.js";
import { settleInitDue } from "./hosts/auto-init.js";
import { repoFacts } from "./hosts/repo-facts.js";
import { formatUpdateNudge, maybeRefreshInBackground, readUpdateCache, refreshUpdateCache, writeStamp } from "./upkeep.js";
import {
  countBucket,
  errorCode,
  filesBucket,
  durationBucket,
  formatDebug,
  formatStatus,
  firstRunNotice,
  isTrackedCommand,
  langsValue,
  offReason,
  userCanEnable,
  maybeFlushInBackground,
  patchState,
  runFlush,
  track,
  trackFirstRunIfNew,
} from "./telemetry/index.js";
import { installSystemCaFetch } from "./util/system-ca.js";
import { helpExamples, missingCommandHint } from "./cli-help.js";
import { formatCommandSearch, installGraftHelp } from "./cli-help-graft.js";

// Before any command builds an LLM client: they capture globalThis.fetch when created.
installSystemCaFetch();

const program = new Command();
const currentVersion = readCurrentVersion(import.meta.url);

/**
 * Started as `trail` rather than `graft`. Decided once, before any command is
 * registered, because it changes which commands exist: under trail the old
 * `graft trail …` group moves to the top level, `check` hands its name to the
 * team check (the freshness check is `build --check`), and `stats` and
 * `trail status` become one `status`. Under graft nothing moves. Trail's setup
 * prompt runs as trail whichever name started it (`asksForTrail`).
 */
if (asksForTrail(process.argv.slice(2))) setBrand("trail");
const TRAIL = brand() === "trail";

/** Help-screen groups under trail; graft keeps its one flat list. */
const GROUP = {
  find: "Find code · your agent runs these:",
  memory: "Learnings:",
  setup: "Setup:",
  cloud: "Workspace · your team's view, across repos:",
  ci: "CI:",
} as const;

/** Put a command in a help group, under trail only. */
function grouped(c: Command, heading: string): Command {
  if (TRAIL) c.helpGroup(heading);
  return c;
}

/**
 * What the `query` telemetry event will say, filled in by the command as it runs
 * and emitted once from the `postAction` hook below.
 *
 * A module-level slot rather than a threaded parameter because the repo root is
 * resolved deep inside each action (`queryRoot`) while the event is emitted
 * centrally — and because a command that calls `process.exit` should simply
 * report nothing, which falls out of never emitting until postAction.
 */
let queryNote: { repo?: string; hit?: "yes" | "no"; command?: string; notes?: string } = {};

/** How long a CLI call's automatic price download may take (see `noteQuery`). */
const CLI_PRICES_TIMEOUT_MS = 5_000;

/** Record the repo a query ran against, and pass it straight through so call
 *  sites stay one line.
 *
 *  `autoPrices: false` is for the long-running commands (`mcp`, `viz`): they
 *  answer nothing with this pricing (each MCP tool call prices itself in
 *  `callToolScoped`), so waiting on a price download before the server reads
 *  its first message would only risk the host's startup timeout, and would
 *  spend the "prices just updated" line on a call nobody sees.
 *
 *  A CLI process cannot leave a download running after its answer the way the
 *  MCP server does (Node would stay up until it ended, and the agent's shell
 *  waits for that), so here the download itself is capped at
 *  {@link CLI_PRICES_TIMEOUT_MS} and the call waits for it to end. */
async function noteQuery(dir: string, opts: { autoPrices?: boolean } = {}): Promise<string> {
  queryNote.repo = dir;
  // The backstop for a terminal-driven agent that passed no `--agent-model`,
  // which in practice is most of them. GitHub Copilot is the case that needs it:
  // graft registers no MCP server for it, so it drives the CLI from a VS Code
  // terminal, and with no hook surface either there was nothing left to name the
  // model — every Copilot session reported tokens and no dollars. VS Code writes
  // the running model into its own chat session files; `hostModelFor` reads it
  // and owns the per-host gating. Set BEFORE `sessionPricing`, which resolves
  // the model through the call scope this writes to.
  //
  // Ranked below `--agent-model` (see `resolveModel`), so an agent that names
  // itself is unaffected — with one exception, which is why this is read even
  // when the flag WAS passed: an agent behind a router ("Auto") reports the
  // family it belongs to rather than the model, and the host's record is the
  // same claim one decimal place better. See `refinesModelId`.
  setHostModel(hostModelFor(dir));
  // Every retrieval command funnels through here, which makes it the one place
  // that can price this session's tokens before a formatter needs the number.
  // A named model graft has no price for is priced by updating the LiteLLM
  // prices first, when the user chose that (the installer's automatic updates question,
  // or `graft prices auto on`); see `withAutoPrices`.
  const pricing = sessionPricing(dir);
  setPricing(
    opts.autoPrices === false
      ? pricing
      : await withAutoPrices(pricing, { timeoutMs: CLI_PRICES_TIMEOUT_MS, waitMs: CLI_PRICES_TIMEOUT_MS + 2_000 }),
  );
  setRepoRoot(dir);
  // Deliberately NO per-model table here. That table is only correct for a host
  // whose model list graft can read, which today means Kilo — and Kilo reaches
  // graft over MCP, never through this CLI. Wiring it unconditionally meant any
  // terminal-driven agent on a machine that merely HAS Kilo installed was shown
  // Kilo's price list. Every caller on this path can pass `--agent-model` and
  // get one exact figure instead, which is the better answer anyway.
  setModelTable(null);
  // A call a few minutes after another one in this repo gets the short savings
  // nudge: the agent has just read the long one (see `savingsTurnNudge`). Only
  // this agent's own calls count: another agent in the same repo (Kilo, a
  // minute before Copilot) is on a turn of its own.
  const caller = callerKey("cli");
  setCompactNudge(calledRecently(dir, new Date(), caller));
  setTurnModels(turnModels(dir, new Date(), caller));
  setClaimListener((tokens) => fileClaim(dir, tokens));
  return dir;
}

/** The command running now, as `graft savings --last` names it. Set in preAction. */
let runningCommand = "";

/**
 * Everything the CLI does with a saving, done the moment a footer claims it and
 * before the output is printed — the one point a pipe that stops reading early
 * (`Select-Object -First`, `head`) cannot cut off.
 *
 *  - The lifetime ledger behind `graft savings`. Without this writer, a host that
 *    drives graft from a TERMINAL — Copilot, and anything else with neither a
 *    hook surface nor the MCP server wired — prints every saving and files none.
 *    `mcp` never reaches here: its server files each call as it serves it.
 *  - The recent-calls log behind `graft savings --last` and the short nudge.
 *  - A copy of the savings line on stderr when stdout is piped, since the pipe
 *    may filter the footer out. Not under Claude Code, which reads both streams
 *    together and whose hooks keep the count; `GRAFT_STDERR_SAVINGS=0` turns it
 *    off for any other host that captures both.
 */
function fileClaim(repo: string, tokens: number): void {
  if (runningCommand === "mcp") return;
  const s = claimedSummary(tokens);
  recordSavedTokens(repo, currentModel(repo, liveClaudeSession(repo)?.model), tokens, undefined, {
    channel: "cli",
    command: queryNote.command ?? runningCommand,
    usd: s.usd,
    measured: s.measured,
  });
  recordRecentCall(repo, { command: queryNote.command ?? runningCommand, tokens: s.tokens, usd: s.usd, model: s.model, measured: s.measured, warnings: tallyWarnings() || undefined, caller: callerKey("cli") ?? undefined });
  if (!process.stdout.isTTY && process.env.CLAUDECODE === undefined && process.env.GRAFT_STDERR_SAVINGS !== "0") {
    const copy = stderrSavingsCopy(tokens);
    if (copy) console.error(copy);
  }
}

/** Whether a query found anything. Only the commands that have a result count in
 *  hand call this; the property is simply absent for the others. */
function noteHit(found: boolean): void {
  queryNote.hit = found ? "yes" : "no";
}

const GLOBAL_OPTIONS_HEADING = "Global options (before or after the command):";

program
  .name(brand())
  .usage("[global options] <command> [command options]")
  .description(
    TRAIL
      ? "A code map for your coding agents, and the learnings each session leaves\n" +
          "in your repo's .trail/, so everyone's Claude in the repo starts from them."
      : "Build a repo's context graph as linked markdown, and keep it in sync with the code.",
  )
  .optionsGroup(GLOBAL_OPTIONS_HEADING)
  .version(currentVersion, "-v, --version")
  .option("--dir <path>", "context graph directory (default: <repo>/graft)")
  .option(
    "--agent-model <id>",
    "model YOU are running, to price saved tokens — not --model",
  )
  .optionsGroup("LLM options (used by `build --deep`; or set the env vars once):")
  .option("--provider <name>", "LLM wire format: openai | anthropic | litellm | orcarouter | llm-incubator (env GRAFT_PROVIDER)")
  .option("--model <id>", "model id for the LLM pass (env GRAFT_MODEL; default: the latest Claude Haiku the endpoint serves, else claude-haiku-5-5)")
  .option("--api-key <key>", "provider API key (env GRAFT_API_KEY, then ANTHROPIC_AUTH_TOKEN)")
  .option("--base-url <url>", "LLM endpoint URL (env GRAFT_BASE_URL, then ANTHROPIC_BASE_URL; default: the Databricks AI Gateway)")
  // graft's own help (installGraftHelp, below) carries examples on every command.
  .addHelpText("after", TRAIL ? helpExamples(brand(), false) : "");
// -v/--version still works; it is just not listed among the global options.
program.options.find((o) => o.long === "--version")?.hideHelp();

interface GlobalOpts {
  dir?: string;
  provider?: string;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  agentModel?: string;
}

/**
 * Endpoint, key and model picked for this run by an interactive step (the endpoint
 * choice and auth recovery of src/ai/llm-auth.ts, the Databricks model choice of
 * `build --deep`) that replace a value given as a CLI flag; and the model `build
 * --deep` found to use when none is configured (src/ai/deep-default-model.ts).
 */
let llmOverride: Pick<EngineConfig, "apiKey" | "model" | "baseUrl" | "defaultModel"> = {};

/** Config drawn from the global CLI flags (env + defaults fill the rest). */
function cliConfig(): EngineConfig {
  const o = program.opts<GlobalOpts>();
  return {
    contextDir: o.dir,
    provider: o.provider as ProviderKind | undefined,
    model: llmOverride.model ?? o.model,
    apiKey: llmOverride.apiKey ?? o.apiKey,
    baseUrl: llmOverride.baseUrl ?? o.baseUrl,
    // Set only when `build --deep` found the latest Claude Haiku the endpoint serves.
    ...(llmOverride.defaultModel ? { defaultModel: llmOverride.defaultModel } : {}),
  };
}

const isInteractive = (): boolean => !!(process.stdin.isTTY && process.stdout.isTTY);

/** The deps of the endpoint / auth guards (src/ai/llm-auth.ts) for this process. */
function llmGuardDeps(): LlmGuardDeps {
  return {
    config: cliConfig(),
    env: process.env,
    store: userEnvStore(),
    out: (l) => console.log(l),
    err: (l) => console.error(l),
    prompt: isInteractive() ? terminalPrompter() : undefined,
  };
}

/** Apply what an endpoint / auth guard settled to the rest of this run: env vars in place, flag values via {@link llmOverride}. */
function applyLlmChanges(changes: LlmChanges): void {
  for (const [name, value] of Object.entries(changes.env)) process.env[name] = value;
  if (changes.config.baseUrl) llmOverride = { ...llmOverride, baseUrl: changes.config.baseUrl };
  if (changes.config.apiKey) llmOverride = { ...llmOverride, apiKey: changes.config.apiKey };
}

/**
 * After a deep build failed: when the failures say the key was rejected or the
 * endpoint unreachable, offer (in a terminal) to change the URL and/or key and
 * check them, so the re-run works. Best effort: never turns the reported failure
 * into a different crash.
 */
async function offerLlmFix(messages: (string | undefined)[]): Promise<void> {
  if (!isInteractive()) return;
  const problems = llmProblems(messages);
  if (!problems.includes("auth") && !problems.includes("unreachable")) return;
  try {
    console.error("");
    const r = await ensureLlmAuth(llmGuardDeps());
    if (r.status === "ok" || r.status === "unverified") {
      console.log(`  Re-run \`${cmd("graft build --deep")}\` to resume from what is cached.`);
    }
  } catch {
    // the failure was reported already
  }
}

const engineFrom = (): Graft => new Graft(cliConfig());

/**
 * Warn (never fail) when a user's `-e` extension has no parser, so it is never a silent
 * no-op — `graft build -e ".vue"` used to accept it, index nothing, and exit 0. The
 * supported set is listed so `-e` also answers "what is actually supported".
 */
function warnUnsupportedExtensions(exts?: string[], repo?: string): void {
  if (!exts?.length) return;
  // Plain text is `.txt` plus what `repo` added with `graft config index-text add`.
  if (repo) useTextExtensions(readTextScope(repo).exts);
  // `-e` picks the files `--deep` summarizes, and plain text never is one
  // (context/build.ts), so `-e txt` would be a quiet no-op: say what does index it.
  for (const e of exts) {
    const shown = e.trim().startsWith(".") ? e.trim() : `.${e.trim()}`;
    if (plainTextExtensions().includes(shown.toLowerCase())) {
      console.error(
        `⚠ -e "${shown}": -e picks what --deep summarizes, and plain text is never summarized. ` +
          `To index ${shown} files as searchable chunks, use ${cmd("--index-text")} (or ${cmd("graft config index-text on")}).`,
      );
    }
  }
  const bad = unsupportedExtensions(exts);
  if (bad.length === 0) return;
  for (const e of bad) {
    const shown = e.trim().startsWith(".") ? e.trim() : `.${e.trim()}`;
    console.error(`⚠ -e "${shown}": no parser registered for this extension, so it is ignored.`);
  }
  console.error(`  supported: ${supportedExtensions().join(" ")}`);
}

/** Text for the omitted-`[dir]` case, shared by every query command's help. */
const DIR_ARG = ["[dir]", "repository root (default: nearest ancestor with a graft/ index)"] as const;

/**
 * The root a query runs against: the dir the user named, else the nearest
 * ancestor holding a graft index (`graph/root.ts`) so a shell or agent session
 * in a subdirectory still finds the graph. The walk is announced on stderr —
 * answering from an ancestor's graph must never be silent.
 */
function queryRoot(dir?: string): string {
  if (dir !== undefined) return resolve(dir);
  const { root, levels } = nearestGraftRoot(process.cwd(), program.opts<GlobalOpts>().dir);
  if (levels > 0) console.error(`${tag()} no code map here: answering from ${contextDirFor(root, program.opts<GlobalOpts>().dir)}`);
  return root;
}

/**
 * Bring the graph up to date with the working tree before a query answers from it
 * — the same gate the MCP tools run (see `graph/refresh.ts`). Cheap when nothing
 * moved; a structural, $0 rebuild when it did. The note goes to stderr so `--json`
 * stdout stays machine-readable.
 */
async function refreshBefore(dir: string, opts: { refresh?: boolean }): Promise<void> {
  const globalDir = program.opts<GlobalOpts>().dir;
  const root = resolve(dir);
  const disabled = opts.refresh === false;
  const ws = readWorkspace(root, globalDir);
  const r = ws
    ? await ensureFreshChildren(root, ws.children, { contextDir: globalDir, disabled })
    : await ensureFreshGraph(root, { contextDir: globalDir, disabled });
  const note = refreshNote(r);
  if (note) console.error(note);
  // The manual `graft build --deep` nudge, or with auto-deep on the automatic
  // run's state (started, running, failed) — see graph/auto-deep.ts.
  const deep = deepNoticeFor(root, { contextDir: globalDir, children: ws?.children, mayStart: !disabled });
  if (deep) console.error(deep.note);
  setDeepDue(deep?.reason ?? null);
  // Outdated agent instructions are refreshed here when that is safe (see
  // hosts/auto-init.ts); the tally recommends `graft init` only when it was not.
  // `--no-refresh` writes nothing: the reason is still reported.
  const init = settleInitDue(root, { children: ws?.children }, process.env, !disabled);
  if (init.note) console.error(init.note);
  setInitDue(init.reason);
}

/**
 * After a build that split `root` in parts, or made it one map again: the agent
 * instructions `init` wrote there say how to work in a repository built in
 * parts only where it is one (hosts/repo-facts.ts), so they are refreshed the
 * way a query refreshes them (hosts/auto-init.ts): only text this graft may
 * rewrite by itself is rewritten, and otherwise `graft init` is recommended.
 */
function afterPartsChange(root: string): void {
  const init = settleInitDue(root);
  if (init.note) console.error(init.note);
  else if (init.reason) console.error(`· run \`${cmd("graft init")}\` here to update the agent instructions: ${init.reason}`);
}

/** In a repository built in parts, before a query that reads the links between
 * them: make them again if a part changed (after {@link refreshBefore}, which
 * rebuilds the parts). The note, when that failed, goes to stderr. */
async function relinkBefore(dir: string, globalDir: string | undefined, opts: { refresh?: boolean }): Promise<void> {
  const note = await refreshLinks(dir, { contextDir: globalDir, disabled: opts.refresh === false });
  if (note) console.error(note);
}

/** Attached to every query command: `--no-refresh` answers from the graph exactly
 * as it is on disk, no rebuild. */
const NO_REFRESH_FLAG = ["--no-refresh", "skip the freshness check: answer from the graph as-is"] as const;

const VIZ_TABS = ["context", "code", "outline"] as const;
type VizTab = (typeof VIZ_TABS)[number];

/**
 * `--tabs context,code` → the tabs to write into an exported page.
 *
 * An unknown name is a caller mistake worth failing on rather than silently
 * dropping: a page exported with a typo'd tab list would be missing a tab and
 * nothing would say why. Undefined means "all of them", which is the default the
 * exporter already applies.
 */
function parseTabs(raw: string | undefined): VizTab[] | undefined {
  if (raw === undefined) return undefined;
  const want = raw.split(",").map((t) => t.trim()).filter(Boolean);
  const bad = want.filter((t) => !VIZ_TABS.includes(t as VizTab));
  if (bad.length > 0 || want.length === 0) {
    console.error(`✗ --tabs takes a comma-separated subset of ${VIZ_TABS.join(", ")}${bad.length ? `, not "${bad.join('", "')}"` : ""}`);
    process.exit(1);
  }
  return want as VizTab[];
}

/**
 * Commands that own the upgrade story themselves (`version`, `upgrade`) or must
 * not editorialize on stderr at startup (`mcp` runs its own upkeep at boot, and
 * `_update-check` IS the fetch).
 */
const UPKEEP_SKIP = new Set(["version", "upgrade", "_update-check", "_savings-report-flush", "mcp", "/h", "/help"]);

/**
 * Every other command: top up the cached registry answer in the background and,
 * if a newer graft is out, say so once on stderr. This is what makes the CLI the
 * cache filler for the hooks, which are not allowed to touch the network.
 */
program.hook("preAction", (_parent, action) => {
  // Ahead of the skip check: `mcp` is skipped here but is exactly the command
  // that needs this. Its process is long-lived, so one `--agent-model` in the
  // host's .mcp.json args prices every tool call the server goes on to serve.
  setAgentModel(program.opts<GlobalOpts>().agentModel);
  runningCommand = action.name();
  // A failed `init` / `build` ends with where to report it (this fork's issue tracker).
  if (action.parent === program && reportHintApplies(action.name(), action.opts<{ check?: boolean }>())) armReportHint();
  if (UPKEEP_SKIP.has(action.name())) return;
  // Someone typing graft by hand learns its new name, once a day. Agents,
  // hooks, CI and pipes never see it (see graftNotice).
  const renamed = graftNotice({ ran: spelling(action), tty: Boolean(process.stderr.isTTY) });
  if (renamed) console.error(renamed);
  // Someone typing trail in a repo whose graft-era hooks can't reach it learns
  // the one command that moves it (init itself is that command).
  const stranded = action.name() === "init" ? null : strandedRepoNotice({ cwd: process.cwd(), tty: Boolean(process.stderr.isTTY) });
  if (stranded) console.error(stranded);
  maybeRefreshInBackground();
  const nudge = formatUpdateNudge(currentVersion, readUpdateCache()?.latest);
  if (nudge) console.error(nudge);
  // Telemetry, in the order a user should experience it: disclose first, then
  // record, then (at most once a day, detached) send. Every step is a no-op in a
  // fork, in CI, under DO_NOT_TRACK, or after `graft telemetry disable`.
  const notice = firstRunNotice();
  if (notice) console.error(notice);
  trackFirstRunIfNew();
  maybeFlushInBackground();
});

/**
 * The `query` event, emitted after the command rather than before it, so it can
 * carry what the query actually did. A command that exits early via
 * `process.exit` never reaches here and is simply not counted — under-reporting
 * is the right failure mode for a metric.
 */
program.hook("postAction", (_parent, action) => {
  // The ledger's third writer, alongside the Claude hooks and the MCP server.
  // Without it a host that drives graft from a TERMINAL — Copilot, Kilo and
  // anything else with neither a hook surface nor the MCP server wired — prints
  // every saving and files none, leaving `graft savings` permanently empty.
  // `mcp` is excluded because that server files each call as it serves it.
  //
  // Filed as each footer claims its saving (`fileClaim`, wired in `noteQuery`),
  // not here: a pipe that stops reading early (`| Select-Object -First 40`,
  // `| head`) ends the process before this hook runs, and the saving used to be
  // lost from the ledger along with the footer.
  // `trail build --check` is graft's `check`, and counts as it always has.
  const name = queryNote.command ?? action.name();
  if (!isTrackedCommand(name)) return;
  track("query", { command: name, surface: "cli", hit: queryNote.hit, notes: queryNote.notes }, { repo: queryNote.repo });
});

/** `graft ask`, `graft build`: a command as graft spells it, whatever ran it. */
function spelling(action: Command): string {
  const words: string[] = [];
  for (let c: Command | null = action; c && c.parent; c = c.parent) words.unshift(c.name());
  return ["graft", ...words].join(" ");
}

// Hidden: spawned detached by maybeSyncInBackground when a workspace repo's
// learnings changed, or uses are waiting to go. Running it by hand syncs now.
program
  .command("_trail-sync", { hidden: true })
  .description("internal: send this repo's learnings and the waiting uses to the Trail workspace")
  .argument("[dir]", "target repo directory", ".")
  .action(async (dir: string) => {
    await runSyncChild(resolve(dir));
  });

// Hidden: spawned detached by maybeRefreshBranches.
program
  .command("_trail-branches", { hidden: true })
  .description("internal: fetch, then note which files teammates' open branches change and the learnings they carry")
  .argument("[dir]", "target repo directory", ".")
  .action((dir: string) => {
    refreshBranches(resolve(dir), { prs: true });
  });

program
  .command("_trail-claim", { hidden: true })
  .description("internal: wait for a sign-in through the link trail handed the agent, then connect the workspace")
  .action(async () => {
    const got = await waitForConnect();
    if (got && "cloud" in got) addAgentEntries();
  });

program
  .command("_trail-pair", { hidden: true })
  .description("internal: after `init --pair`, wait for the connect and the review in the browser, then upload the repo's learnings")
  .argument("<state>")
  .argument("<dir>")
  .argument("[server]", "the Trail the run reported to (init's --server)")
  .option("--resumed", "a later command's wait, after the first one ran out")
  .action(async (state: string, dir: string, server: string | undefined, o: { resumed?: boolean }) => {
    // Trail cloud is permanently off in this fork: refuse before any server or pair state is written.
    if (!cloudEnabled()) {
      console.error(`✗ ${CLOUD_DISABLED}`);
      process.exitCode = 1;
      return;
    }
    const base = serverUrl(server);
    if (base) useServer(base);
    await finishPair(state, resolve(dir), o.resumed ? { resumed: true, waitMs: WAIT_MS } : {});
  });

program
  .command("_update-check", { hidden: true })
  .description("internal: refresh the cached latest-version answer")
  .action(() => {
    refreshUpdateCache();
  });

// Hidden for the same reason as _update-check: only ever spawned detached, by
// maybeFlushInBackground. Running it by hand is harmless — it drains the queue.
program
  .command("_telemetry-flush", { hidden: true })
  .description("internal: POST the queued anonymous usage events")
  .action(async () => {
    await runFlush();
  });

// Hidden: spawned detached by the savings report's maybeFlushInBackground
// (src/reporting/flush.ts). Bounded by a watchdog so a hung connection cannot
// leave a process behind; a batch cut off by it is recovered by the next flush.
program
  .command("_savings-report-flush", { hidden: true })
  .description("internal: send the queued savings-report rows to the database")
  .action(async () => {
    setTimeout(() => process.exit(0), 60_000).unref();
    const { runFlush: runReportFlush } = await import("./reporting/flush.js");
    await runReportFlush();
    process.exit(0);
  });

grouped(program.command("savings-report"), GROUP.setup)
  .description(
    "Opt-in: also send each saving graft records (install id, day, model, tokens, dollars — no repo, path or user) to the company database for analytics. Off until enabled",
  )
  .argument("[action]", "status (default) | enable | disable | flush", "status")
  .addHelpText(
    "after",
    // Under graft, the entry in cli-help-graft.ts says all of this.
    !TRAIL ? "" : [
      "",
      "  status    whether it is on, the install id, the database, what is queued and the last send",
      "  enable    start queueing; a background process sends the queue at most every 5 minutes",
      "  disable   stop, and discard what was not sent yet",
      "  flush     send the queue now, in the foreground, and print the outcome",
      "",
      "Errors are never shown during normal commands. The database can turn reporting off",
      "for everyone (DISABLE_COST_SAVINGS_REPORTING); it is checked before every send.",
    ].join("\n"),
  )
  .action(async (action: string) => {
    const report = await import("./reporting/command.js");
    switch (action) {
      case "status":
        console.log(report.formatReportingStatus());
        return;
      case "enable":
        console.log(report.enableReporting());
        return;
      case "disable":
        console.log(report.disableReporting());
        return;
      case "flush": {
        const r = await report.flushNow();
        console.log(report.formatFlushResult(r));
        process.exit(r.ok || r.skipped === "disabled" ? 0 : 1);
        return;
      }
      default:
        console.error(`✗ unknown action "${action}": expected status, enable, disable, or flush`);
        process.exit(1);
    }
  });

// Hidden from the help list: telemetry is permanently off, so there is nothing to
// configure. The command still runs, and `graft telemetry --help` still explains it.
grouped(program.command("telemetry", { hidden: true }), GROUP.setup)
  .description("Show the anonymous usage stats status — permanently off in this version; `debug` shows that nothing is queued")
  .argument("[action]", "status (default) | enable | disable | debug", "status")
  .action((action: string) => {
    switch (action) {
      case "status":
        console.log(formatStatus());
        return;
      case "enable":
        // Permanently off: there is nothing to turn on, and no setting is written.
        console.error("✗ telemetry cannot be enabled: it is permanently disabled in this version of graft. Nothing is recorded or sent.");
        process.exit(1);
        return;
      case "disable":
        console.log("telemetry: off. It is permanently disabled in this version of graft; nothing is recorded or sent.");
        return;
      case "debug":
        console.log(formatDebug());
        return;
      default:
        console.error(`✗ unknown action "${action}": expected status, enable, disable, or debug`);
        process.exit(1);
    }
  });

// Hidden under trail, where -v says the same; listed under graft as it was.
program
  .command("version", { hidden: TRAIL })
  .description("Print the installed version and the latest published on npm")
  .action(() => {
    const latest = getNpmViewVersion();
    console.log(formatVersionReport(currentVersion, latest));
  });

grouped(program.command("issues"), GROUP.setup)
  .description(`Open the issue tracker where you can report a bug or request a feature for ${brand()}`)
  .action(() => {
    console.log(`Report issues at: ${ISSUES_URL}`);
    openBrowser(ISSUES_URL);
  });

grouped(program.command("about"), GROUP.setup)
  .alias("info")
  .description(`Where to read about ${brand()}: the project homepage, the fork homepage (the changelog of the changes in this fork) and its copy in this build, and where to report issues with this fork`)
  .argument("[target]", `open one in your browser: ${ABOUT_TARGETS.join(" or ")}`)
  .action((raw: string | undefined) => {
    const changelog = findChangelog(resolvePackageJsonPath(import.meta.url));
    if (raw === undefined) {
      console.log(formatAbout(brand(), currentVersion, changelog));
      return;
    }
    const target = parseAboutTarget(raw);
    if (target === "home") {
      console.log(`Project homepage: ${PROJECT_URL}`);
      openBrowser(PROJECT_URL);
      return;
    }
    if (target === "web" || (target === "fork" && !changelog)) {
      if (target === "fork") console.log("The fork changelog is not in this installation (expected docs/changelog.html next to package.json); opening the fork homepage instead.");
      console.log(`Fork homepage: ${FORK_HOMEPAGE_URL}`);
      openBrowser(FORK_HOMEPAGE_URL);
      return;
    }
    if (target === "fork" && changelog) {
      console.log(`Fork changelog: ${changelog}`);
      console.log(`                ${fileUri(changelog)}`);
      openLocalFile(changelog);
      return;
    }
    console.error(`✗ unknown target "${raw}": expected ${ABOUT_TARGETS.join(" or ")}, or nothing to print both`);
    process.exit(1);
  });

// Disabled in this fork: new versions ship as the offline installer kit, so the
// command installs nothing (no npm install, no trail package, no move to trail)
// and points to the release page. Hidden from the help list, like `telemetry`;
// `graft upgrade --help` still explains it.
grouped(program.command("upgrade", { hidden: true }), GROUP.setup)
  .description("Disabled in this fork: download the latest offline installer kit from the fork's release page instead")
  .action(() => {
    console.error(upgradeDisabledMessage());
    process.exit(1);
  });

grouped(program.command("build"), GROUP.setup)
  .description(
    TRAIL
      ? "Rebuild the code map in .trail/cache/ ($0, no key). --check fails if it's stale; --deep adds LLM summaries."
      : "Build graft/ from your code: wiring graph + per-file cards ($0, no key). " +
          "Add --deep for the LLM concept map + per-symbol summaries/crux.",
  )
  .argument("[dir]", "repository root", ".")
  .option("--check", "build nothing: fail if graft/ is stale relative to the code (for CI)")
  .option("--json", "with --check: output the drift as JSON")
  .option("--deep", "run the LLM pass: concept nodes (graft/*.md) + per-symbol summary/crux")
  .option(
    "--force",
    "with --deep: re-summarize EVERY file and symbol, ignoring the LLM cache (default: only changed or new ones) — costs a full LLM pass",
  )
  .option("-e, --extensions <exts...>", 'code extensions to include (e.g. ".ts" ".py"); an extension with no parser is ignored with a warning that lists the supported set')
  .option("-j, --concurrency <n>", "files summarized in parallel during --deep (default 5)")
  .option(
    "--synth-concurrency <n>",
    "concept synthesis batches in flight at once during --deep (default 4). Separate from -j: " +
      "each synthesis call carries a whole batch of summaries, not one file",
  )
  .option("--no-reuse", "re-parse every file instead of replaying unchanged ones from the extraction cache")
  .option("--lsp", "add compiler-grade call edges via a language server if one is installed (opt-in, slower; e.g. rust-analyzer, clangd)")
  .option("--allow-partial", "with --deep: exit 0 even when some files' summaries failed (default: a degraded meaning tier exits 1)")
  .option(
    "--follow-submodules",
    "include initialized Git submodules recursively; persisted for later builds and automatic refreshes",
  )
  .option(
    "--no-follow-submodules",
    "exclude Git submodules; persisted for later builds and automatic refreshes (default)",
  )
  .option(
    "--follow-nested-repos",
    "include nested Git clones the index does not track (a multi-repo manifest checkout, or any repo cloned into the tree) " +
      "as ONE graph, so imports across them resolve; persisted for later builds and automatic refreshes",
  )
  .option(
    "--no-follow-nested-repos",
    "exclude untracked nested Git clones; persisted for later builds and automatic refreshes (default)",
  )
  .option(
    "--index-text",
    "index plain-text .txt files, each cut into chunks with their own line spans (never summarized by --deep); " +
      "persisted for later builds and automatic refreshes",
  )
  .option(
    "--no-index-text",
    "leave .txt files out of the graph; persisted for later builds and automatic refreshes (default)",
  )
  .option(
    "--index-text-dir <path>",
    "index .txt files only under this folder (relative to the repo root, with its subtree), repeatable; turns " +
      "--index-text on. Code is still indexed everywhere. Persisted, REPLACING the saved list; " +
      "`graft config index-text-dirs add|remove|list` manages it one entry at a time",
    (val: string, prev: string[]) => [...prev, val],
    [] as string[],
  )
  .option(
    "--include-dir <name>",
    "index a directory the built-in skip list leaves out (node_modules, dist, build, _build, out, target, vendor, coverage, " +
      "__pycache__, venv) — a bare name, repeatable (e.g. --include-dir build --include-dir vendor); dot-dirs are never " +
      "overridable. Persisted, REPLACING the saved list; `graft config include-dirs add` adds to it instead",
    (val: string, prev: string[]) => [...prev, val],
    [] as string[],
  )
  .option(
    "--exclude-dir <name>",
    "skip a directory — repeatable. A bare NAME (themes) skips it at any depth; a root-relative PATH " +
      "(src/themes) skips only that one and its subtree; a GLOB (src/*-old, **/generated) matches root-relative " +
      "paths. Persisted like --include-dir, REPLACING the saved list, and wins over it; " +
      "`graft config exclude-dirs add|remove|list` manages the list one entry at a time",
    (val: string, prev: string[]) => [...prev, val],
    [] as string[],
  )
  .option(
    "--only-dir <path>",
    "only index files under this repo-relative path, repeatable; the wiring walk and the --deep " +
      "concept pass both honor it. Recorded in the graph fingerprint so a later build " +
      "(and the hooks/refresh path) walks the same set; everything outside the list is skipped",
    (val: string, prev: string[]) => [...prev, val],
    [] as string[],
  )
  .option(
    "--all-parts",
    "for a repository too big for one map: build each of its parts into its own map, one after another, " +
      "with an index here so queries from here search them all (later builds here rebuild every part)",
  )
  .option("--no-gitignore", "skip writing graft/ into .gitignore (same as GRAFT_NO_GITIGNORE=1)")
  .option("--no-ignore", "skip writing .ignore for ripgrep re-admit (same as GRAFT_NO_IGNORE=1)")
  .option(
    "--workspace <file>",
    "build the folders of this VS Code .code-workspace file, and remember it (default: the one `graft init` chose in [dir], else ask when [dir] holds one)",
  )
  .option("--no-workspace", "this time, ignore .code-workspace files and build [dir] itself")
  .action(async (
    dir: string,
    opts: {
      check?: boolean;
      json?: boolean;
      deep?: boolean;
      force?: boolean;
      extensions?: string[];
      concurrency?: string;
      reuse?: boolean;
      lsp?: boolean;
      allowPartial?: boolean;
      synthConcurrency?: string;
      includeDir?: string[];
      excludeDir?: string[];
      onlyDir?: string[];
      allParts?: boolean;
      followSubmodules?: boolean;
      followNestedRepos?: boolean;
      indexText?: boolean;
      indexTextDir?: string[];
      gitignore?: boolean;
      ignore?: boolean;
      workspace?: string | false;
    },
    command: Command,
  ) => {
    if (opts.check) {
      // The freshness check, which was `graft check`. Counted as `check` so the
      // metric carries on across the rename; the dir defaults like a query's.
      queryNote.command = "check";
      await runCheckCommand(command.args[0], { extensions: opts.extensions, json: opts.json }, cmd("graft check"));
      return;
    }
    const buildStartedAt = Date.now();
    if (opts.gitignore === false) process.env.GRAFT_NO_GITIGNORE = "1";
    if (opts.ignore === false) process.env.GRAFT_NO_IGNORE = "1";
    const concurrency = opts.concurrency ? Math.max(1, Number(opts.concurrency)) : undefined;
    if (opts.concurrency && !Number.isFinite(concurrency)) {
      console.error(`✗ --concurrency must be a number, got "${opts.concurrency}"`);
      process.exit(1);
    }
    const synthConcurrency = opts.synthConcurrency ? Math.max(1, Number(opts.synthConcurrency)) : undefined;
    if (opts.synthConcurrency && !Number.isFinite(synthConcurrency)) {
      console.error(`✗ --synth-concurrency must be a number, got "${opts.synthConcurrency}"`);
      process.exit(1);
    }
    warnUnsupportedExtensions(opts.extensions, resolve(dir ?? "."));
    // --force only changes what the LLM pass recomputes; without --deep there is none.
    if (opts.force && !opts.deep) {
      console.error("✗ --force only applies with --deep (it re-runs the LLM pass on every file): `graft build --deep --force`");
      process.exit(1);
    }
    // Persisted BEFORE the build itself runs, so this invocation's walks (and
    // every later no-flag build / hooks refresh) see it identically — the
    // walkDir call sites read it from state, not from a threaded option.
    const buildConfigPatch: BuildConfig = {};
    if (opts.includeDir && opts.includeDir.length > 0) {
      // --include-dir takes bare SKIP_DIRS-style directory NAMES (shouldSkipDir
      // compares a single path segment), never paths, and dot-dirs are never
      // overridable at all (see the option's own help text) — reject anything
      // else up front instead of silently persisting a value that can never
      // match a real directory name.
      for (const name of opts.includeDir) {
        const problem = includeDirProblem(name);
        if (problem) {
          console.error(`✗ --include-dir "${name}": ${problem}`);
          process.exit(1);
        }
      }
      buildConfigPatch.includeDirs = opts.includeDir;
    }
    if (opts.excludeDir && opts.excludeDir.length > 0) {
      // Accepted shapes, unlike --include-dir's bare names only: a NAME
      // (`themes`) excludes that segment at any depth, a root-relative PATH
      // (`src/themes`) excludes exactly one directory and its subtree, and a
      // GLOB matches root-relative paths. Dot-names are accepted rather than
      // rejected — they are already skipped, so naming one is redundant, not a
      // mistake.
      for (const name of opts.excludeDir) {
        const problem = excludeDirProblem(name);
        if (problem) {
          console.error(`✗ --exclude-dir "${name}": ${problem}`);
          process.exit(1);
        }
      }
      buildConfigPatch.excludeDirs = opts.excludeDir.map(normalizeExcludeEntry);
    }
    // The whitelist is NOT persisted to `.graft/config.json`: it belongs with the
    // graph (the fingerprint records it at build time), never in the source repo,
    // so a `--only-dir` build leaves no trace under the repo being indexed.
    let onlyDirs: string[] | undefined;
    if (opts.onlyDir && opts.onlyDir.length > 0) {
      // --only-dir takes a repo-relative path prefix, normalized to the same
      // posix, no-`./`, no-trailing-slash form `--in` uses, so the prefix match
      // is exact. A prefix that normalizes to "" (a bare "/" or ".") is rejected:
      // it would mean "match nothing" or "match everything", neither of which is
      // a deliberate whitelist.
      const normalized = opts.onlyDir.map((p) => normalizePathPrefix(p)).filter((p) => p !== "");
      if (normalized.length === 0) {
        console.error("✗ --only-dir: expected a non-empty repo-relative path");
        process.exit(1);
      }
      onlyDirs = normalized;
    }
    // Read before the heap check below, which must count the files this build
    // will have: `--index-text` adds `.txt` files the saved setting leaves out.
    const indexTextWasExplicit = command.getOptionValueSource("indexText") === "cli";
    if (indexTextWasExplicit && typeof opts.indexText === "boolean") {
      buildConfigPatch.indexText = opts.indexText;
    }
    if (opts.indexTextDir && opts.indexTextDir.length > 0) {
      // Folders to take `.txt` files from: naming one asks for text there, so it
      // turns indexText on, and contradicts an explicit --no-index-text.
      if (indexTextWasExplicit && opts.indexText === false) {
        console.error("✗ --index-text-dir indexes .txt files under a folder, so it cannot go with --no-index-text");
        process.exit(1);
      }
      for (const p of opts.indexTextDir) {
        const problem = indexTextDirProblem(p);
        if (problem) {
          console.error(`✗ --index-text-dir "${p}": ${problem}`);
          process.exit(1);
        }
      }
      buildConfigPatch.indexText = true;
      buildConfigPatch.indexTextDirs = [...new Set(opts.indexTextDir.map((p) => normalizeDirEntry("indexTextDirs", p)))];
    }
    // A large repo is built in a Node with a bigger heap (util/heap.ts): this same
    // command, run again as a child, before anything is asked or written.
    if (!process.env[HEAP_RAISED_ENV] && heapArgs().length > 0) {
      const target = resolve(dir);
      let count = 0;
      try {
        const saved = readTextScope(target);
        const files = listSourceFiles(
          target,
          contextDirFor(target, program.opts<GlobalOpts>().dir),
          undefined,
          onlyDirs ? new Set(onlyDirs) : undefined,
          { on: buildConfigPatch.indexText ?? saved.on, dirs: buildConfigPatch.indexTextDirs ?? saved.dirs, exts: saved.exts },
        );
        // A text file weighs about one file per chunk it yields (graph/text.ts).
        for (const f of files) {
          if (!isPlainTextPath(f)) count += 1;
          else {
            try {
              count += textFileLoad(statSync(f).size);
            } catch {
              count += 1;
            }
          }
        }
      } catch {
        /* unreadable folder: the build itself reports it */
      }
      if (count > BIG_REPO_FILES) {
        const code = relaunchWithBigHeap();
        if (code !== null) process.exit(code);
      }
    }
    const followSubmodulesWasExplicit = command.getOptionValueSource("followSubmodules") === "cli";
    if (followSubmodulesWasExplicit && typeof opts.followSubmodules === "boolean") {
      buildConfigPatch.followSubmodules = opts.followSubmodules;
    }
    const followNestedReposWasExplicit = command.getOptionValueSource("followNestedRepos") === "cli";
    if (followNestedReposWasExplicit && typeof opts.followNestedRepos === "boolean") {
      buildConfigPatch.followNestedRepos = opts.followNestedRepos;
    }
    // Same choice as `init`: a VS Code workspace's folders (wherever they live) are the roots to build.
    const buildRoot = resolve(dir);
    const codeWsChoice = await chooseCodeWorkspace(buildRoot, { workspace: opts.workspace }, "build");
    if (codeWsChoice === undefined) {
      console.log("Cancelled — nothing was built.");
      process.exit(130);
    }
    const codeWs = codeWsChoice.ws;
    // `--no-workspace` is a one-off here (init's own builds pass it), so only a pick or `--workspace` is saved.
    if (opts.workspace !== false && codeWsChoice.remember !== undefined) {
      patchBuildConfig(buildRoot, { codeWorkspace: codeWsChoice.remember });
    }
    const roots = codeWs ? codeWs.folders : [buildRoot];
    if (Object.keys(buildConfigPatch).length > 0) {
      for (const root of roots) patchBuildConfig(root, buildConfigPatch);
    }
    // The folder graft keeps generated files in short of room for this build (on
    // drive C: under 20 GB free, or anywhere too little for the estimated map):
    // suggest `graft files location` before anything is built. Not in an
    // automatic run, which nobody watches.
    if (!process.env[AUTO_DEEP_CHILD_ENV]) {
      const globalDir = program.opts<GlobalOpts>().dir;
      const envDir = process.env.GRAFT_DIR;
      const advice = storeLocationAdvice(
        roots.map((root) => {
          const override = (root === buildRoot ? globalDir : undefined) ?? (envDir ? resolve(root, envDir) : undefined);
          return { root, mapDir: contextDirFor(root, override) };
        }),
        onlyDirs,
      );
      for (const line of advice) console.error(line);
    }
    // Databricks gateway: check the key, then use the model already set when the
    // gateway serves it; only otherwise ask which of its models to use.
    let deepSkip: string | undefined;
    if (opts.deep) {
      // GRAFT_BASE_URL / GRAFT_API_KEY / GRAFT_MODEL saved by `graft api url|key` /
      // `graft model` reach new terminals only; a terminal (or IDE) opened earlier
      // would otherwise run with graft's defaults while `graft model` shows the
      // saved value. What this process sets itself still wins.
      applySavedSettings();
      // A provider with its own endpoint plus a custom endpoint URL: the custom one is used (nothing is asked).
      const endpoint = await resolveEndpointConflict(llmGuardDeps());
      if ("cancelled" in endpoint) {
        console.log("Cancelled — nothing was built.");
        process.exit(130);
      }
      applyLlmChanges(endpoint.changes);
      // In a terminal, a rejected key / unreachable endpoint is fixed here (change or
      // skip the URL and the key) instead of failing every LLM call of the build.
      let listings: DatabricksListing[] | undefined;
      /** Model ids the auth check listed; `listingTried` tells "could not list" from "did not ask". */
      let listedIds: string[] | undefined;
      let listingTried = false;
      if (isInteractive()) {
        // Databricks: every route when the model choice below runs (it reuses the listings); with
        // --model it does not, and the configured model's route alone answers the check.
        // The endpoint picked above is remembered once it passes; a skip saves nothing.
        const auth = await ensureLlmAuth({ ...llmGuardDeps(), allRoutes: !cliConfig().model }, { pendingSaves: endpoint.saves });
        if (auth.status === "cancelled") {
          console.log("Cancelled — nothing was built.");
          process.exit(130);
        }
        if (auth.status === "skipped") deepSkip = auth.reason;
        else if (auth.status !== "failed") {
          applyLlmChanges(auth.changes);
          listings = auth.listings;
          listedIds = auth.status === "ok" ? auth.ids : undefined;
          listingTried = true;
        }
      }
      if (!deepSkip) {
        // No model configured (no --model, GRAFT_MODEL unset): the latest Claude Haiku the
        // endpoint serves, not a fixed id. Graft's built-in default stays when it lists none.
        const detected = await detectDeepDefaultModel({
          config: cliConfig(),
          env: process.env,
          ids: listedIds,
          listings,
          listingFailed: listingTried && !listedIds && !listings,
        });
        if (detected) {
          llmOverride = { ...llmOverride, defaultModel: detected.model };
          // The Databricks model choice below names the model it uses itself.
          if (!resolveConfig(cliConfig()).databricks) {
            console.error(
              `ℹ GRAFT_MODEL is not set: using ${detected.model}, the latest Claude Haiku ${detected.endpoint} serves — \`${cmd("graft model")}\` picks another.`,
            );
          }
        }
        const choice = await chooseDatabricksDeepModel({
          config: cliConfig(),
          env: process.env,
          out: (l) => console.log(l),
          err: (l) => console.error(l),
          prompt: isInteractive() ? terminalPrompter() : undefined,
          store: userEnvStore(),
          listings,
        });
        if ("cancelled" in choice) {
          console.log("Cancelled — nothing was built.");
          process.exit(130);
        }
        if ("skip" in choice) deepSkip = choice.skip;
        else {
          llmOverride = { ...llmOverride, model: choice.config.model };
        }
      }
    }
    const fmt = (o: Record<string, number>) =>
      Object.entries(o)
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => `${n} ${k}`)
        .join(", ");

    // --deep needs a key; without one, degrade to the $0 structural build.
    let deep = opts.deep;
    const resolved = resolveConfig(cliConfig());
    if (deep && deepSkip) {
      deep = false;
      console.error(
        `⚠ ${deepSkip} — falling back to the structural build (no LLM summaries).\n` +
          (resolved.databricks
            ? `  Set GRAFT_API_KEY to a Databricks personal access token (\`${cmd("graft api key")}\`), then re-run \`${cmd("graft build --deep")}\`.\n` +
              `  ${databricksTokenHint()}.`
            : `  Fix the endpoint URL and the API key (\`${cmd("graft api url")}\`, \`${cmd("graft api key")}\`), then re-run \`${cmd("graft build --deep")}\`.`),
      );
    }
    if (deep && !resolved.apiKey) {
      deep = false;
      console.error(
        "⚠ no API key set, so falling back to the structural build (no LLM summaries).\n" +
          (resolved.databricks
            ? `  Set GRAFT_API_KEY to a Databricks personal access token (\`${cmd("graft api key")}\`), then re-run \`${cmd("graft build --deep")}\`\n` +
              `  to add concept nodes and summaries. ${databricksTokenHint()}.`
            : `  Set GRAFT_API_KEY (\`${cmd("graft api key")}\`), and GRAFT_BASE_URL / GRAFT_MODEL for your provider\n` +
              `  (\`${cmd("graft api url")}\`, \`${cmd("graft model")}\`), then re-run \`${cmd("graft build --deep")}\` to add concept nodes and summaries.`),
      );
    }
    if (deep && resolved.usedLegacyEnv) {
      console.error(
        "⚠ using OPENROUTER_API_KEY (deprecated): prefer GRAFT_API_KEY + GRAFT_BASE_URL.",
      );
    }
    // An automatic run (graph/auto-deep.ts) exists only to write the summaries: a
    // structural build in its place would be reported as a success that changed
    // nothing. It fails instead, and the reason above reaches the user.
    if (opts.deep && !deep && process.env[AUTO_DEEP_CHILD_ENV]) {
      console.error("✗ the automatic deep build stopped: it can't write summaries until the cause above is fixed.");
      process.exitCode = 1;
      return;
    }

    const buildGlobalDir = program.opts<GlobalOpts>().dir;
    const label = (target: string) => relative(buildRoot, target).split("\\").join("/") || ".";
    // `--dir` names the map of [dir] itself; each workspace folder keeps its own.
    const overrideFor = (target: string) => (target === buildRoot ? buildGlobalDir : undefined);
    if (codeWs) {
      console.error(`· VS Code workspace ${basename(codeWs.file)}: building ${roots.length} folder(s): ${roots.map(label).join(", ")}`);
    }

    // `part`: one part of a repository built as one map per part (graph/parts-build.ts).
    // Such a build throws GraphTooLargeError on, for the parts build to split it further.
    const buildOne = async (target: string, override: string | undefined, part = false): Promise<void> => {
      // A repository built as one map per part: a build here rebuilds every part, unless
      // it asks for something else (one map of some folders, or the parts planned afresh).
      const partsWs = part ? null : readWorkspace(target, override);
      if (partsWs && isPartsWorkspace(partsWs) && !onlyDirs && !opts.allParts) {
        await buildParts(target, override, partsWs.children, partsWs.children);
        return;
      }
      // Workspace parent: build each child into its OWN graft/ + a workspace index.
      if (!part && isWorkspaceBuildRoot(target, override)) {
        await runWorkspaceBuild(target, {
          deep: !!deep,
          force: !!deep && !!opts.force,
          extensions: opts.extensions,
          concurrency,
          synthConcurrency,
          childConfig: cliConfig(),
          override,
          includeDirs: opts.includeDir,
          excludeDirs: opts.excludeDir,
          followSubmodules: followSubmodulesWasExplicit ? opts.followSubmodules : undefined,
          followNestedRepos: followNestedReposWasExplicit ? opts.followNestedRepos : undefined,
          indexText: buildConfigPatch.indexText,
          indexTextDirs: buildConfigPatch.indexTextDirs,
          packageName: readPackageName(import.meta.url),
        });
        return;
      }

      const engine = new Graft({ ...cliConfig(), contextDir: override });
      // Another build or sync of this map already running as this one starts.
      const overlap = lockHeldByOther(join(contextDirFor(target, override), CACHE_DIR));
      // --deep: concept nodes first, then the wiring graph links cards up to them.
      let conceptErrors: string[] = [];
      let conceptFatal: string | undefined;
      // A large repo is parsed before the LLM is asked anything: one too big for one map
      // stops here, not after a concept pass it paid for. The parse is cached, so the
      // wiring pass below replays it.
      if (deep && listSourceFiles(target, contextDirFor(target, override), undefined, onlyDirs ? new Set(onlyDirs) : undefined).length > BIG_REPO_FILES) {
        const checkProgress = startProgressLine();
        const checked = await engine
          .graph(target, {
            reuse: opts.reuse,
            onlyDirs,
            onProgress: ({ index, total, file }) =>
              checkProgress.update(`checking the size: parsing ${index + 1}/${total}: ${file.slice(0, 40).padEnd(40)}`),
          })
          .then(
            () => null,
            (err: unknown) => {
              if (err instanceof GraphTooLargeError) return err;
              throw err;
            },
          )
          .finally(() => checkProgress.end());
        if (checked) {
          await tooBig(checked, target, override, part);
          return;
        }
      }
      if (deep) {
        const conceptProgress = startProgressLine();
        const c = await engine.init(target, {
          extensions: opts.extensions,
          onlyDirs,
          force: opts.force,
          synthConcurrency,
          onProgress: ({ phase, index, total, file }) =>
            conceptProgress.update(
              `${phase === "summarize" ? "reading" : "writing"} concepts ${index + 1}/${total}: ${file.slice(0, 40).padEnd(40)}`,
            ),
        }).catch(async (err: unknown) => {
          conceptProgress.end();
          // Only the stage and a code enum; the message stays on this machine.
          track("build_failed", { stage: "summarize", code: errorCode(err) }, { repo: target });
          await printLlmFailureHints([err instanceof Error ? err.message : String(err)], cliConfig());
          await offerLlmFix([err instanceof Error ? err.message : String(err)]);
          throw err;
        });
        conceptProgress.end();
        if (c.failedBatches > 0 || c.skippedBatches > 0) {
          // Not a ✓: the node set was not written (see buildContext), so "0 nodes"
          // would read as if the concept map had been emptied.
          console.log(
            `✗ concepts: synthesis incomplete (${c.batches - c.failedBatches - c.skippedBatches}/${c.batches} batches): ` +
              `existing concept nodes kept; ${c.files} files (${c.summarized} read, ${c.cached} cached)`,
          );
        } else {
          const conceptLine = `concepts: ${c.nodes} nodes, ${c.links} links from ${c.files} files (${c.summarized} read, ${c.cached} cached)`;
          if (c.nodes === 0) console.error(`⚠ ${conceptLine}`);
          else console.log(`✓ ${conceptLine}`);
        }
        for (const e of c.errors) console.error(`✗ ${e}`);
        conceptErrors = c.errors;
        conceptFatal = c.fatal;
      }

      // Wiring graph — always; LLM meaning only with --deep.
      const graphProgress = startProgressLine();
      let tooLarge: GraphTooLargeError | undefined;
      const g = await engine.graph(target, {
        llm: deep,
        force: deep ? opts.force : undefined,
        concurrency,
        reuse: opts.reuse,
        lsp: opts.lsp,
        onlyDirs,
        // A part's map: also what the links to the other parts are made from.
        boundary: part || undefined,
        onProgress: ({ phase, index, total, file }) =>
          graphProgress.update(
            `${phase === "enrich" ? "summarizing" : "parsing"} ${index + 1}/${total}: ${file.slice(0, 50).padEnd(50)}`,
          ),
      }).catch(async (err: unknown) => {
        graphProgress.end();
        // Too big for one map: not a failure to report, a list of parts to build instead.
        if (err instanceof GraphTooLargeError) {
          tooLarge = err;
          return null;
        }
        track("build_failed", { stage: "graph", code: errorCode(err) }, { repo: target });
        if (deep) {
          await printLlmFailureHints([err instanceof Error ? err.message : String(err)], cliConfig());
          await offerLlmFix([err instanceof Error ? err.message : String(err)]);
        }
        throw err;
      });
      graphProgress.end();
      if (!g) {
        await tooBig(tooLarge!, target, override, part);
        return;
      }
      const wiringLine = `wiring: ${g.nodes} nodes (${fmt(g.byKind)}), ${g.edges} edges, ${g.cards} cards [${g.languages.join(", ")}]`;
      // No files at all is not a success: no ✓, and the reason follows the footer.
      if (g.files === 0) console.error(`⚠ ${wiringLine}`);
      else console.log(`✓ ${wiringLine}`);
      console.log(`  parsed: ${g.parsed} of ${g.files} files (${g.reused} replayed from cache)`);
      // Worth one line: this build started from a graph the user never built *here*.
      if (g.seededFrom) console.log(`  seeded: copied a starting graph from ${g.seededFrom} (git worktree)`);
      if (deep) {
        const m = g.meaning;
        console.log(`  meaning: ${m.computed} computed, ${m.cached} cached, ${m.stale} stale, ${m.pending} pending`);
      }
      console.log(`  → ${g.contextDir}`);
      if (!part && isPartsWorkspace(readWorkspace(target, override))) {
        // The index would still win over this map in every query.
        removeWorkspace(target, override);
        console.log("  this map replaces the map per part built here before (each part's own map stays in its folder)");
      }
      if (!part && opts.allParts) console.log("  --all-parts: the repository fits one map, so it got one");
      // The activation event. Everything here is a bucket or a fixed label: repo
      // scale rather than a file count, a language set rather than file names.
      track(
        "build_completed",
        {
          files_bucket: filesBucket(g.files),
          langs: langsValue(g.languages),
          mode: deep ? "deep" : "fast",
          duration_bucket: durationBucket(Date.now() - buildStartedAt),
          incremental: String(g.reused > 0),
          overlap: String(overlap),
        },
        { repo: target },
      );
      for (const e of g.errors) console.error(`✗ ${e}`);
      // A language whose depth grammar didn't load was parsed by its breadth stand-in:
      // say which, and the install that fixes it. Nothing when everything loaded.
      const fallbackNotice = nativeFallbackNotice(g.nativeFallback, readPackageName(import.meta.url));
      if (fallbackNotice) console.error(fallbackNotice);

      const rel = relative(process.cwd(), g.contextDir) || "graft";
      // A part's map: where maps are kept is said once, after all the parts.
      if (part) {
        if (!isOutside(target, g.contextDir)) console.log(`  ${rel}/ is a local cache.`);
      } else if (!isOutside(target, g.contextDir) && process.env.GRAFT_NO_GITIGNORE) {
        console.log(`  ${rel}/ is a local cache: add it to your gitignore if you want it untracked.`);
      }
      // Upstream also printed "<map>/ is git-ignored (added automatically), a local cache; teammates run
      // `graft build` to get their own." after every build, and this fork used to say "the map is kept
      // outside the repo, so nothing in the repo changed" for a map in the profile store. Both are left out.

      // A build that found no files used to end on the footer above, a "✓ 0 nodes"
      // that read like a broken install. The usual cause is a folder git-ignored by
      // the repo it sits in: graft lists files as git does, and git lists nothing.
      if (g.files === 0) {
        const cause = diagnoseEmptyBuild(target, g.contextDir, onlyDirs);
        if (cause) {
          console.error("");
          for (const l of formatEmptyBuild(cause, target, deep ? "graft build --deep" : "graft build")) console.error(l);
        }
      }

      // #127: a --deep run whose LLM calls failed used to print the same success
      // footer and exit 0, so a quota-exhausted build looked identical to a clean
      // one and `graft check` still said "in sync" (it only ever checked Tier-1).
      // The structural graph IS still written and every successful summary is
      // cached, so this is a loud warning about a degraded tier, not a rollback.
      if (deep) {
        const m = g.meaning;
        const failed =
          m.failedFiles > 0 || m.fatal !== undefined || conceptErrors.length > 0 || conceptFatal !== undefined;
        if (failed) {
          const ready = m.computed + m.cached;
          const total = ready + m.stale + m.pending;
          const pct = total > 0 ? Math.round((ready / total) * 100) : 0;
          console.error("");
          console.error(`✗ the deep pass did not complete, so the meaning tier is incomplete.`);
          if (conceptFatal) console.error(`  concepts: ${conceptFatal}`);
          if (m.fatal) console.error(`  summaries: ${m.fatal}`);
          if (m.failedFiles > 0) {
            const skipped = m.skippedFiles > 0 ? `, ${m.skippedFiles} never attempted` : "";
            console.error(`  ${m.failedFiles} file(s) failed to summarize${skipped}.`);
          }
          if (conceptErrors.length > 0) console.error(`  ${conceptErrors.length} concept-pass error(s).`);
          console.error(`  meaning coverage: ${ready}/${total} symbols (${pct}%).`);
          await printLlmFailureHints([conceptFatal, m.fatal, ...conceptErrors, ...g.errors], cliConfig());
          console.error(
            `  Nothing computed was lost: re-run \`${cmd("graft build --deep")}\` to resume from what is cached.\n` +
              "  Pass --allow-partial to accept a degraded meaning tier and exit 0.",
          );
          await offerLlmFix([conceptFatal, m.fatal, ...conceptErrors, ...g.errors]);
          if (!opts.allowPartial) process.exitCode = 1;
        }
      }
    };

    /** Ask which of the listed parts to build (numbers), until the picks fit one map;
     * "all" (or 0, when offered) for one map per part. */
    const pickParts = async (report: TooLargeReport, choices: string[], all: boolean): Promise<string[] | "all" | null> => {
      const prompter = terminalPrompter();
      const question = all
        ? "  Build which part(s) now? 0 or all for every part (one map each), or numbers from the list, separated by spaces or commas (Enter: none): "
        : "  Build which part(s) now? Numbers from the list, separated by spaces or commas (Enter: none): ";
      for (;;) {
        let answer: string;
        try {
          answer = (await prompter.ask(question)).trim();
        } catch {
          return null;
        }
        if (answer === "") return null;
        const words = answer.split(/[\s,]+/).filter(Boolean);
        if (all && words.some((w) => w.toLowerCase() === "all" || w === "0")) {
          if (words.length === 1) return "all";
          console.error("  ⚠ all builds every part: answer 0 or all alone, or numbers without it");
          continue;
        }
        const nums = words.map(Number);
        const bad = nums.filter((k) => !Number.isInteger(k) || k < 1 || k > choices.length);
        if (bad.length > 0) {
          console.error(`  ⚠ not a number from the list: ${answer}`);
          continue;
        }
        const paths = [...new Set(nums.map((k) => choices[k - 1]!))];
        // A folder inside another one picked adds nothing to it.
        const kept = paths.filter((p) => !paths.some((q) => q !== p && p.startsWith(`${q}/`)));
        const chars = kept.reduce((s, p) => s + (report.parts.find((x) => x.path === p)?.chars ?? 0), 0);
        if (chars > report.budget) {
          console.error(`  ⚠ together their map would be about ${mb(chars)}, more than the ${mb(report.budget)} one map holds: pick fewer or smaller parts`);
          continue;
        }
        return kept;
      }
    };

    /** A build stopped as too big: list the parts, and in a terminal offer to build some. */
    const buildPartInstead = async (err: GraphTooLargeError, target: string, override: string | undefined): Promise<void> => {
      const { lines, choices, all } = formatTooLarge(err.report, cmd(deep ? "graft build --deep" : "graft build"));
      console.error("");
      for (const l of lines) console.error(l);
      process.exitCode = GRAPH_TOO_LARGE_EXIT;
      if (!isInteractive() || choices.length === 0) return;
      const picks = await pickParts(err.report, choices, all.length > 0);
      if (!picks) return;
      if (picks === "all") {
        await buildParts(target, override, all);
        return;
      }
      process.exitCode = 0;
      const before = onlyDirs;
      onlyDirs = picks;
      console.error(`\n· building ${picks.map((p) => `--only-dir ${p}`).join(" ")}`);
      try {
        await buildOne(target, override);
      } finally {
        // The next root of a VS Code workspace is built as asked, not with these picks.
        onlyDirs = before;
      }
    };

    /** A build too big for one map: a part throws on to the parts build splitting it,
     * `--all-parts` builds every part, anything else lists the parts to pick from. */
    const tooBig = async (err: GraphTooLargeError, target: string, override: string | undefined, part: boolean): Promise<void> => {
      if (part) throw err;
      if (opts.allParts) {
        const { parts } = allPartsPlan(err.report);
        if (parts.length > 0) {
          console.error(`\n· too big for one map (about ${mb(err.report.estimatedChars)}, one map holds at most ${mb(err.report.budget)}): building it as one map per part`);
          await buildParts(target, override, parts);
          return;
        }
      }
      await buildPartInstead(err, target, override);
    };

    /** Build `parts` of `target` one after another, each into its own map, and index
     * them at `target`'s map (graph/parts-build.ts). `keep`: parts already indexed. */
    const buildParts = async (target: string, override: string | undefined, parts: string[], keep: string[] = []): Promise<void> => {
      const what = target === buildRoot ? basename(target) : label(target);
      console.error(`\n· building ${parts.length} part(s) of ${what}, each into its own map, one after another`);
      // Each part is built whole: the --only-dir of this command named folders of `target`.
      const before = onlyDirs;
      onlyDirs = undefined;
      let r: PartsBuildResult;
      try {
        r = await buildAllParts(
          target,
          parts,
          {
            buildPart: async (dir, name) => {
              console.error(`\n— ${name}/`);
              await buildOne(dir, undefined, true);
            },
            log: (l) => console.error(l),
          },
          { override, keep },
        );
      } finally {
        onlyDirs = before;
      }
      console.error("");
      if (r.index) {
        console.log(`✓ one map per part: ${r.listed.length} part(s) indexed → ${r.index}`);
        const here = resolve(process.cwd()) === resolve(target) ? "" : ` ${/\s/.test(target) ? `"${target}"` : target}`;
        console.error(`  · \`${cmd(`graft parts${here}`)}\` lists them by the path that names one: --in <part>/ in a query, or in a prompt to your AI assistant`);
      } else {
        console.error("✗ no part was built, so the map here was left as it was");
      }
      if (r.failed.length > 0) console.error(`  ✗ failed: ${r.failed.map((f) => f.part).join(", ")} (see above): the next \`${cmd("graft build")}\` here tries them again`);
      if (r.tooBig.length > 0) console.error(`  ✗ too big for one map even alone, so left out: ${r.tooBig.join(", ")}; leave folders out with ${cmd("graft config exclude-dirs add <path>")}`);
      const code = r.failed.length > 0 || !r.index ? 1 : r.tooBig.length > 0 ? GRAPH_TOO_LARGE_EXIT : 0;
      if (code !== 0 || process.exitCode === GRAPH_TOO_LARGE_EXIT) process.exitCode = code;
    };

    for (const target of roots) {
      if (codeWs) console.error(`\n— ${label(target)}/`);
      const partsBefore = repoFacts(target).parts === true;
      await buildOne(target, overrideFor(target));
      // Built in parts now, or one map again: the agent instructions say how to work
      // in a repository built in parts only where it is, so bring them up to date.
      if ((repoFacts(target).parts === true) !== partsBefore) afterPartsChange(target);
    }
    // A deep build run by hand that went through fixes what a failed automatic
    // one reported: automatic runs may start again (graph/auto-deep.ts).
    if (deep && !process.exitCode && !process.env[AUTO_DEEP_CHILD_ENV] && clearAutoDeepFailure(buildRoot, buildGlobalDir)) {
      console.error(`· auto-deep: the earlier automatic run failed; this build fixed that, so automatic runs start again when due`);
    }
  });

/**
 * After `ask`, under trail: which shown learnings are a teammate's, and the
 * lookup recorded (the learnings shown are a use, which is what the team page
 * counts as reuse; the tokens saved ride along). Then the background upkeep
 * that keeps branches and the workspace current. Spawns no git itself. Teammates' branches come up after an edit
 * instead, once there's a function to compare (notes/edit-overlap.ts).
 */
function afterAsk(r: AskResult, repo: string): void {
  // Every lookup is reported, not only ones that showed a learning: the tokens
  // the map saved are what the team page's running total counts. A no-op unless
  // this machine is connected and the repo is the workspace's.
  recordLookup(r, repo);
  if (!r.notesChecked) return;
  rememberRepo(repo);
  maybeRefreshBranches(repo);
  const me = noteAuthor(repo);
  const shown = r.notes ?? [];
  if (shown.length) {
    for (const h of shown) h.note.teammate = !!h.note.author && !!me && h.note.author !== me;
  }
  maybeSyncInBackground(repo);
}

grouped(program.command("ask"), GROUP.find)
  .description("Query the graft/ graph: returns ranked nodes + exact file:line, routed to prose or wiring ($0, no key)")
  .argument("<query>", "what you want to understand, in plain words (- reads it from stdin)")
  .argument(...DIR_ARG)
  .option("-n, --limit <n>", "max results", "8")
  .option("--source", "inline the source at each file:line hit (retriever mode: the pack IS the answer, no need to re-open files)")
  .option("--full", "with --source: inline whole definition spans instead of the default ≤8-line crux excerpts")
  .option("--in <path>", "narrow to nodes under this path prefix, filtered before scoring (segment-aware, like scopeOf)")
  .option("--json", "output the result as JSON")
  .option("--no-graph-rank", "rank by lexical relevance only, without the graph-connectivity re-rank (ablation/eval)")
  .option(...NO_REFRESH_FLAG)
  .action(async (query: string, dirArg: string | undefined, opts: { limit: string; source?: boolean; full?: boolean; in?: string; json?: boolean; refresh?: boolean; graphRank?: boolean }) => {
    // The prompt hook passes what the person typed on stdin, out of sight of `ps`.
    if (query === "-") query = readFileSync(0, "utf8").trim();
    const dir = await noteQuery(queryRoot(dirArg));
    await refreshBefore(dir, opts);
    const askGlobalDir = program.opts<GlobalOpts>().dir;
    if (readWorkspace(dir, askGlobalDir)) {
      // Only a structural question ("who calls X") reads the links between parts.
      const { structuralIntent } = await import("./ask/ask.js");
      if (structuralIntent(query)) await relinkBefore(dir, askGlobalDir, opts);
      runWorkspaceAsk(dir, askGlobalDir, query, {
        limit: Number(opts.limit), source: opts.source, full: opts.full, in: opts.in, json: opts.json,
      });
      return;
    }
    const engine = engineFrom();
    let r;
    try {
      r = engine.ask(dir, query, { limit: Number(opts.limit), source: opts.source, full: opts.full, in: opts.in, graphRank: opts.graphRank });
    } catch (err) {
      console.error(`✗ ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
      return;
    }
    noteHit(r.hits.length > 0);
    // Teammates' branches on the same files, and the learnings shown, counted as a use.
    if (TRAIL) afterAsk(r, dir);
    // How many notes reached the agent: the demand side of `trail note`.
    if (r.notesChecked) queryNote.notes = String(Math.min(r.notes?.length ?? 0, 2));
    if (opts.json) {
      console.log(JSON.stringify(r, null, 2));
    } else {
      const { formatAsk } = await import("./ask/ask.js");
      process.stdout.write(formatAsk(r));
      printLines(cloudLines(dir, { command: "ask" }));
    }
  });

grouped(program.command("skeleton"), GROUP.find)
  .description("Signatures-only view of one file from the wiring graph: the cheapest way to see a file's API surface")
  .argument("<file>", "repo-relative path (or unique basename) of the file")
  .argument(...DIR_ARG)
  .option("--json", "output the result as JSON")
  .option(...NO_REFRESH_FLAG)
  .action(async (file: string, dirArg: string | undefined, opts: { json?: boolean; refresh?: boolean }) => {
    const dir = await noteQuery(queryRoot(dirArg));
    await refreshBefore(dir, opts);
    const { skeleton, formatSkeleton } = await import("./ask/ask.js");
    const globalOpts = program.opts<{ dir?: string }>();
    const r = readWorkspace(dir, globalOpts.dir)
      ? federateSkeleton(dir, globalOpts.dir, file)
      : skeleton(dir, file, { contextDir: globalOpts.dir });
    if (opts.json) console.log(JSON.stringify(r, null, 2));
    else process.stdout.write(formatSkeleton(r));
  });

if (!TRAIL) {
  program
    .command("check")
    .description("Fail if graft/ is stale relative to the code (for CI)")
    .argument(...DIR_ARG)
    .option("-e, --extensions <exts...>", "code extensions to include")
    .option("--json", "output the drift as JSON")
    .action(async (dirArg: string | undefined, opts: { extensions?: string[]; json?: boolean }) => {
      await runCheckCommand(dirArg, opts, "graft check");
    });
}
// Under trail, `check` is the team check (teamCheckCommand, with the cloud
// commands below); the freshness check is `trail build --check`.

/**
 * The freshness check: `graft check`, and `trail build --check`. `label` is how
 * the report names the command, so each name prints its own spelling.
 */
async function runCheckCommand(
  dirArg: string | undefined,
  opts: { extensions?: string[]; json?: boolean },
  label: string,
): Promise<void> {
    warnUnsupportedExtensions(opts.extensions);
    const dir = await noteQuery(queryRoot(dirArg));
    const checkGlobalDir = program.opts<GlobalOpts>().dir;
    if (readWorkspace(dir, checkGlobalDir)) {
      await runWorkspaceCheck(dir, checkGlobalDir);
      return;
    }
    const engine = engineFrom();
    const r = engine.check(dir, { extensions: opts.extensions });
    const g = await engine.checkGraph(dir); // graph.json is only judged when it exists

    // A layer that IS present must be in sync; a never-built layer (keyless
    // build skips the markdown layer) is informational, not a failure.
    const bothMissing = r.missing && g.missing;
    const markdownFail = !r.missing && !r.ok;
    const wiringFail = !g.missing && !g.ok;

    if (opts.json) {
      console.log(JSON.stringify({ context: r, graph: g.missing ? null : g }, null, 2));
    } else if (bothMissing) {
      console.log(`${label}: NO GRAPH\n\nNo code map found. Run \`${cmd("graft build")}\` first.`);
    } else {
      if (r.missing) {
        console.log(
          `deep layer: not built (run \`${cmd("graft build --deep")}\` for concept nodes); the wiring graph is the source of truth`,
        );
      } else {
        console.log(formatCheckReport(r, label));
      }
      if (!g.missing) console.log("\n" + formatGraphCheckReport(g));
    }

    if (bothMissing || markdownFail || wiringFail) process.exit(1);
}

program
  .command("deep-threshold")
  .description(
    "Show or set the % of out-of-date node summaries (changed or new code) above which queries recommend `graft build --deep` — " +
      `per repo, or for every repo with --global (default ${DEFAULT_DEEP_STALE_THRESHOLD}; 0 = anything out of date, 100 = never)`,
  )
  .argument("[percent]", "new threshold, 0–100 (omit to show the current one)")
  .argument(...DIR_ARG)
  .option("-g, --global", "set/reset the default for every repo (~/.graft/settings.json); a repo's own value still wins")
  .option("--reset", "remove the value: a repo's falls back to the global one, the global one to the default")
  .action((percentArg: string | undefined, dirArg: string | undefined, opts: { reset?: boolean; global?: boolean }) => {
    // `graft deep-threshold <dir>` shows that repo's value: a lone non-number that
    // names a directory is the dir, not a malformed percent.
    let percent = percentArg;
    if (dirArg === undefined && percent !== undefined && Number.isNaN(Number(percent.replace(/%$/, "")))) {
      if (existsSync(percent) && statSync(percent).isDirectory()) [dirArg, percent] = [percent, undefined];
    }
    // Repo-level, like every `.graft/config.json` setting: the nearest graft root.
    const dir = queryRoot(dirArg);
    if (opts.reset && percent !== undefined) {
      console.error("graft deep-threshold: pass a percent or --reset, not both");
      process.exit(1);
    }
    let value: number | undefined;
    if (percent !== undefined) {
      value = Number(percent.trim().replace(/%$/, ""));
      if (percent.trim() === "" || !isValidDeepStaleThreshold(value)) {
        console.error(`graft deep-threshold: "${percent}" is not a percent between 0 and 100`);
        process.exit(1);
      }
    }
    if (opts.reset || value !== undefined) {
      if (opts.global) patchGlobalSettings({ deepStaleThreshold: value });
      else patchBuildConfig(dir, { deepStaleThreshold: value });
    }

    for (const w of settingsWarnings(dir)) console.error(w);
    const repoPath = buildConfigPath(dir);
    const globalPath = globalSettingsPath();
    const repoValue = readBuildConfig(dir)?.deepStaleThreshold;
    const globalValue = readGlobalSettings()?.deepStaleThreshold;
    const { value: threshold, source } = resolveDeepStaleThreshold(dir);
    const from = { repo: `this repo, ${repoPath}`, global: `global, ${globalPath}`, default: "default" }[source];
    const shown = (v: unknown) => (isValidDeepStaleThreshold(v) ? `${v}%` : "not set");
    console.log(`deep-threshold: ${threshold}% (${from})`);
    console.log(`  this repo: ${shown(repoValue)}`);
    console.log(`  global:    ${shown(globalValue)}`);
    console.log(`  default:   ${DEFAULT_DEEP_STALE_THRESHOLD}%`);
    if (opts.global && source === "repo") {
      console.log(`note: this repo keeps its own ${threshold}% — \`graft deep-threshold --reset\` here to use the global value`);
    }
    const when =
      threshold >= 100
        ? "never shown"
        : threshold === 0
          ? "shown whenever any node summary is out of date (changed or new code)"
          : `shown when more than ${threshold}% of node summaries are out of date (changed or new code)`;
    console.log(`the \`graft build --deep\` recommendation is ${when}`);
    if (readAutoDeep(dir) && threshold < 100) {
      console.log(`auto-deep is on: \`graft build --deep\` runs by itself instead, once ${threshold}% or more are out of date (\`graft auto-deep\`)`);
    }
    const graph = loadGraphCached(contextDirFor(dir, program.opts<GlobalOpts>().dir));
    const s = summaryStaleness(graph);
    if (s.total > 0 && s.summarized === 0) {
      console.log(`now: no \`graft build --deep\` yet — none of the ${s.total} nodes has a prose summary (100% out of date)`);
    } else if (s.total > 0) {
      const outdated = s.stale + s.unsummarized;
      const pct = Math.round((outdated / s.total) * 100);
      console.log(
        `now: ${outdated} of ${s.total} node summaries out of date (${pct}%) — ${s.stale} changed, ${s.unsummarized} new`,
      );
    }
  });

/** What turning auto-deep on means, printed before it is turned on: it spends
 * money without asking, every time the threshold is reached. */
function autoDeepWarning(threshold: number, now: { outdated: number; total: number } | null): string[] {
  const lines = [
    "⚠ auto-deep runs `graft build --deep` by itself, in the background, with no further prompt:",
    `  every time ${threshold}% or more of the node summaries are out of date (the deep-threshold), a graft query or the end of the AI assistant's turn starts one.`,
    "  Each run is an LLM pass over the changed code, sent to the AI endpoint you configured: it spends AI tokens,",
    "  which costs money on a paid key, and on a big repo or after big changes it can cost a lot.",
    "  A failed run is reported on every query and not retried by itself; `graft auto-deep off` stops future runs.",
  ];
  if (threshold >= 100) lines.push("  note: the deep-threshold is 100 (never), so nothing will run until you lower it with `graft deep-threshold <percent>`.");
  else if (threshold === 0) lines.push("  note: the deep-threshold is 0, so any out-of-date summary starts a run — after nearly every change.");
  if (now && now.total > 0) {
    const pct = Math.round((now.outdated / now.total) * 100);
    lines.push(
      `  now: ${now.outdated} of ${now.total} node summaries (${pct}%) are out of date` +
        (pct >= threshold && threshold < 100 && now.outdated > 0 ? ", so the next graft query starts a run." : "."),
    );
  }
  return lines;
}

program
  .command("auto-deep")
  .description(
    "Show or set whether `graft build --deep` runs by itself, in the background, once out-of-date node summaries reach the deep-threshold " +
      "(`graft deep-threshold`) — per repo, or for every repo with --global (default off). On, it spends AI tokens without asking",
  )
  .argument("[state]", "on or off (omit to show the current setting and the last automatic run)")
  .argument(...DIR_ARG)
  .option("-g, --global", "set/reset the default for every repo (~/.graft/settings.json); a repo's own value still wins")
  .option("--reset", "remove the value: a repo's falls back to the global one, the global one to off")
  .option("-y, --yes", "turn it on without the confirmation prompt (the cost warning is still printed)")
  .option(
    "--start-if-due",
    "check in the background whether a run is due and start it if so, then return at once, printing nothing — " +
      "for AI assistants and hooks at the end of a turn; does nothing while auto-deep is off",
  )
  .action(async (stateArg: string | undefined, dirArg: string | undefined, opts: { reset?: boolean; global?: boolean; yes?: boolean; startIfDue?: boolean }) => {
    const states: Record<string, boolean> = { on: true, off: false, true: true, false: false, enable: true, disable: false };
    let state = stateArg;
    // `graft auto-deep <dir>` shows that repo's setting.
    if (dirArg === undefined && state !== undefined && !(state.toLowerCase() in states)) {
      if (existsSync(state) && statSync(state).isDirectory()) [dirArg, state] = [state, undefined];
    }
    const dir = queryRoot(dirArg);
    const globalDir = program.opts<GlobalOpts>().dir;
    if (opts.startIfDue) {
      if (state !== undefined || opts.reset || opts.global) {
        console.error("graft auto-deep: --start-if-due takes no on/off, --reset or --global");
        process.exit(1);
      }
      // Silent by design: it runs after the assistant's reply, unseen.
      kickAutoDeep(dir, { contextDir: globalDir });
      return;
    }
    if (opts.reset && state !== undefined) {
      console.error("graft auto-deep: pass on, off or --reset, not more than one");
      process.exit(1);
    }
    let value: boolean | undefined;
    if (state !== undefined) {
      const key = state.trim().toLowerCase();
      if (!(key in states)) {
        console.error(`graft auto-deep: "${state}" is not on or off`);
        process.exit(1);
      }
      value = states[key];
    }

    const st = deepStalenessFor(dir, { contextDir: globalDir, children: readWorkspace(dir, globalDir)?.children });
    const threshold = readDeepStaleThreshold(dir);
    const now = st ? { outdated: st.staleness.stale + st.staleness.unsummarized, total: st.staleness.total } : null;
    if (opts.reset || value !== undefined) {
      const before = resolveAutoDeep(dir).value;
      // What it will be after the change, to know whether this turns spending on.
      const repoAfter = opts.global ? readBuildConfig(dir)?.autoDeep : value;
      const globalAfter = opts.global ? value : readGlobalSettings()?.autoDeep;
      const after = typeof repoAfter === "boolean" ? repoAfter : typeof globalAfter === "boolean" ? globalAfter : false;
      const turningOn = value === true && (!before || opts.global);
      if (turningOn) {
        for (const l of autoDeepWarning(threshold, now)) console.error(l);
        if (opts.global) console.error("  --global: this applies to every repo on this machine that has no auto-deep setting of its own.");
        applySavedSettings();
        if (!resolveConfig(cliConfig()).apiKey) {
          console.error("  note: no API key is set, so every run will fail until you set one (`graft api key`).");
        }
        if (!opts.yes) {
          if (!isInteractive()) {
            console.error("✗ auto-deep was not turned on: confirm with `graft auto-deep on --yes` (no terminal to ask in).");
            process.exit(1);
          }
          let answer = "";
          try {
            answer = (await terminalPrompter().ask("Turn auto-deep on? [y/N] ")).trim().toLowerCase();
          } catch {
            answer = "";
          }
          if (answer !== "y" && answer !== "yes") {
            console.log("Not changed — auto-deep stays as it was.");
            process.exit(1);
          }
        }
      }
      if (opts.global) patchGlobalSettings({ autoDeep: value });
      else patchBuildConfig(dir, { autoDeep: value });
      // Turning it on again is how a failed run is retried.
      if (after && clearAutoDeepFailure(dir, globalDir)) console.log("the failed automatic run was cleared: the next graft query starts a new one when due");
    }

    for (const w of settingsWarnings(dir)) console.error(w);
    const { value: on, source } = resolveAutoDeep(dir);
    const from = { repo: `this repo, ${buildConfigPath(dir)}`, global: `global, ${globalSettingsPath()}`, default: "default" }[source];
    const shown = (v: unknown) => (v === true ? "on" : v === false ? "off" : "not set");
    console.log(`auto-deep: ${on ? "on" : "off"} (${from})`);
    console.log(`  this repo: ${shown(readBuildConfig(dir)?.autoDeep)}`);
    console.log(`  global:    ${shown(readGlobalSettings()?.autoDeep)}`);
    console.log(`  default:   off`);
    if (opts.global && source === "repo") {
      console.log(`note: this repo keeps its own setting (${on ? "on" : "off"}) — \`graft auto-deep --reset\` here to use the global one`);
    }
    if (on) {
      console.log(
        threshold >= 100
          ? "the deep-threshold is 100 (never), so nothing runs automatically until you lower it (`graft deep-threshold <percent>`)"
          : `\`graft build --deep\` starts by itself in the background once ${threshold === 0 ? "any" : `${threshold}% or more`} of the node summaries are out of date (\`graft deep-threshold\`)`,
      );
    }
    if (now && now.total > 0) {
      console.log(`now: ${now.outdated} of ${now.total} node summaries out of date (${Math.round((now.outdated / now.total) * 100)}%)`);
    }
    const p = autoDeepPaths(dir, globalDir);
    const last = readAutoDeepStatus(p);
    if (last) {
      const at = (iso?: string) => (iso ? new Date(iso).toLocaleString() : "?");
      if (last.state === "running" && autoDeepLockHeld(p)) console.log(`last automatic run: running since ${at(last.startedAt)}`);
      else if (last.state === "succeeded") console.log(`last automatic run: succeeded, ${at(last.startedAt)} – ${at(last.finishedAt)}`);
      else {
        console.log(`last automatic run: FAILED (started ${at(last.startedAt)}): ${last.error ?? "it ended without reporting a result"}`);
        console.log(`  automatic runs are paused: fix the cause, then \`graft build --deep\` once or \`graft auto-deep on\` to retry`);
      }
      console.log(`  output: ${last.log}`);
    }
  });

// `graft config`: list and edit `.graft/config.json` one setting at a time. The
// prose — what each setting means and what an entry may look like — is in
// cli-help-graft.ts, shown by `graft config <setting> --help`.
const REPO_OPT = ["--repo <dir>", "repository root (default: nearest ancestor with a graft/ index, else the current directory)"] as const;
const configRepo = (opts: { repo?: string }) => queryRoot(opts.repo);

const configCommand = grouped(program.command("config"), GROUP.setup).description(
  "List and change this repo's settings in .graft/config.json: excludeDirs, includeDirs, followSubmodules, followNestedRepos, indexText, indexTextDirs, indexTextExtensions",
);

configCommand
  .command("list")
  .description("Show every setting in .graft/config.json with its value, its default and what it does")
  .option(...REPO_OPT)
  .action((opts: { repo?: string }) => {
    console.log(formatConfigList(configRepo(opts)));
  });

function dirListCommands(name: string, key: DirListKey, what: string): void {
  const group = configCommand.command(name).alias(key).description(`List, add or remove ${what} (${key})`);
  const show = (repo: string) => {
    const list = readDirList(repo, key);
    if (list.length === 0) {
      console.log(`${key}: none`);
      return;
    }
    console.log(`${key}:`);
    for (const e of list) {
      const note = dirEntryNote(key, e, repo);
      console.log(`  ${e}${note ? `  — ${note}` : ""}`);
    }
  };
  // indexTextDirs only narrows indexText: adding a folder means "index the text
  // there", so it turns indexText on; emptying the list widens it to the whole repo.
  const textScopeNote = (repo: string): void => {
    if (key !== "indexTextDirs") return;
    const on = readFlag(repo, "indexText").value;
    if (readDirList(repo, key).length === 0) {
      console.log(
        on
          ? `· ${key} is empty, so every .txt file in the repository is indexed — \`${cmd("graft config index-text off")}\` stops that`
          : `· ${key} is empty; indexText is off, so no .txt file is indexed`,
      );
    } else if (!on) {
      console.log(`· indexText is off, so these folders take effect once it is on: \`${cmd("graft config index-text on")}\``);
    }
  };
  group
    .command("list")
    .description(`Show the ${key} entries, each with how it matches`)
    .option(...REPO_OPT)
    .action((opts: { repo?: string }) => show(configRepo(opts)));
  group
    .command("add")
    .description(`Add entries to ${key}; ones already there are left as they are`)
    .argument(
      "<entries...>",
      key === "excludeDirs"
        ? "names, root-relative paths or globs"
        : key === "indexTextDirs"
          ? "folder paths relative to the repo root"
          : "bare directory names",
    )
    .option(...REPO_OPT)
    .action((entries: string[], opts: { repo?: string }) => {
      for (const e of entries) {
        const problem = dirProblem(key, e);
        if (problem) {
          console.error(`✗ ${cmd(`graft config ${name} add`)} "${e}": ${problem}`);
          process.exit(1);
        }
      }
      const repo = configRepo(opts);
      const { added, present } = addDirEntries(repo, key, entries);
      for (const e of added) {
        const note = dirEntryNote(key, e, repo);
        console.log(`✓ added ${e}${note ? `  — ${note}` : ""}`);
      }
      for (const e of present) console.log(`· ${e} is already in ${key}`);
      let changed = added.length > 0;
      if (key === "indexTextDirs" && !readFlag(repo, "indexText").value) {
        writeFlag(repo, "indexText", true);
        console.log(`✓ indexText: on — .txt files are indexed from the folders in ${key} only`);
        changed = true;
      }
      if (changed) console.log(CONFIG_APPLY_NOTE());
    });
  group
    .command("remove")
    .alias("rm")
    .description(`Remove entries from ${key}, written as \`list\` shows them`)
    .argument("<entries...>", "entries to remove")
    .option(...REPO_OPT)
    .action((entries: string[], opts: { repo?: string }) => {
      const repo = configRepo(opts);
      const { removed, missing } = removeDirEntries(repo, key, entries);
      for (const e of removed) console.log(`✓ removed ${e}`);
      for (const e of missing) console.error(`· ${e} is not in ${key} — \`${cmd(`graft config ${name} list`)}\` shows what is`);
      if (removed.length) textScopeNote(repo);
      if (removed.length) console.log(CONFIG_APPLY_NOTE());
      if (missing.length && !removed.length) process.exitCode = 1;
    });
  group
    .command("clear")
    .description(`Remove every ${key} entry`)
    .option(...REPO_OPT)
    .action((opts: { repo?: string }) => {
      const repo = configRepo(opts);
      const cleared = clearDirEntries(repo, key);
      if (!cleared.length) {
        console.log(`${key} was already empty`);
        return;
      }
      console.log(`✓ removed ${cleared.length} entr${cleared.length === 1 ? "y" : "ies"}: ${cleared.join(", ")}`);
      textScopeNote(repo);
      console.log(CONFIG_APPLY_NOTE());
    });
}
dirListCommands("exclude-dirs", "excludeDirs", "the directories left out of the graph");
dirListCommands("include-dirs", "includeDirs", "the built-in skipped directories indexed anyway");
dirListCommands("index-text-dirs", "indexTextDirs", "the folders plain-text files are indexed from");

function flagCommand(name: string, key: FlagKey, what: string): Command {
  return configCommand
    .command(name)
    .alias(key)
    .description(`Show or set ${key}: ${what}`)
    .argument("[value]", "on or off (also true/false, yes/no); omit to show the current value")
    .option(...REPO_OPT)
    .action((value: string | undefined, opts: { repo?: string }) => {
      const repo = configRepo(opts);
      if (value !== undefined) {
        const on = parseOnOff(value);
        if (on === null) {
          console.error(`✗ ${cmd(`graft config ${name}`)}: "${value}" is not on or off`);
          process.exit(1);
        }
        const before = readFlag(repo, key).value;
        writeFlag(repo, key, on);
        console.log(`✓ ${key}: ${on ? "on" : "off"}${before === on ? " (unchanged)" : ""}`);
        if (before !== on) console.log(CONFIG_APPLY_NOTE());
        return;
      }
      const { value: current, set } = readFlag(repo, key);
      console.log(`${key}: ${current ? "on" : "off"}${set ? "" : " (default)"}`);
      if (key === "indexText") {
        const exts = [".txt", ...textExtensionsOf({ indexTextExtensions: readDirList(repo, "indexTextExtensions") }).filter((e) => !claimedByParser(e))];
        console.log(`  files: ${exts.join(", ")}${exts.length > 1 ? "" : ` (\`${cmd("graft config index-text add <ext>")}\` adds more)`}`);
        const dirs = readDirList(repo, "indexTextDirs");
        if (dirs.length) console.log(`  only under: ${dirs.join(", ")}${current ? "" : " (once it is on)"}`);
        else if (current) console.log(`  in every folder (\`${cmd("graft config index-text-dirs add <folder>")}\` narrows it)`);
      }
    });
}

/**
 * `graft config index-text add|remove|list|clear`: the extensions indexText
 * indexes as plain text on top of `.txt` (`indexTextExtensions`). Subcommands of
 * the on/off command itself, so one command owns everything about which text is
 * indexed; commander dispatches `add`/`remove`/`list`/`clear` here and anything
 * else to the on/off action.
 */
function textExtensionCommands(group: Command): void {
  const key = "indexTextExtensions" as const;
  const name = "index-text";
  // The on/off command has its own --repo, and commander hands it the --repo
  // written after `add .log` too (options are split off before the subcommand is
  // found), so a subcommand reads its repo from either place.
  const repoOf = (opts: { repo?: string }) => configRepo({ repo: opts.repo ?? group.opts<{ repo?: string }>().repo });
  // Like indexTextDirs: adding an extension asks for those files to be indexed,
  // so it turns indexText on; the list itself has no effect while it is off.
  const offNote = (repo: string): void => {
    if (!readFlag(repo, "indexText").value) {
      console.log(`· indexText is off, so these extensions take effect once it is on: \`${cmd("graft config index-text on")}\``);
    }
  };
  group
    .command("list")
    .description("Show the extensions indexed as plain text: .txt, then the ones added")
    .option(...REPO_OPT)
    .action((opts: { repo?: string }) => {
      const repo = repoOf(opts);
      const list = readDirList(repo, key);
      console.log(`${key}: ${list.length ? "" : "none — only .txt files are plain text"}`.trimEnd());
      for (const e of list) {
        const note = textExtensionNote(e);
        console.log(`  ${e}${note ? `  — ${note}` : ""}`);
      }
      offNote(repo);
    });
  group
    .command("add")
    .description("Index files with these extensions as plain text too (.log, .out, ...); turns indexText on")
    .argument("<extensions...>", "file extensions, with or without the dot, that graft does not parse")
    .option(...REPO_OPT)
    .action((entries: string[], opts: { repo?: string }) => {
      for (const e of entries) {
        const problem = dirProblem(key, e);
        if (problem) {
          console.error(`✗ ${cmd(`graft config ${name} add`)} "${e}": ${problem}`);
          process.exit(1);
        }
      }
      const repo = repoOf(opts);
      const { added, present } = addDirEntries(repo, key, entries);
      for (const e of added) console.log(`✓ added ${e} — indexed as plain text, cut into chunks like .txt`);
      for (const e of present) console.log(`· ${e} is already in ${key}`);
      let changed = added.length > 0;
      if (!readFlag(repo, "indexText").value) {
        writeFlag(repo, "indexText", true);
        console.log("✓ indexText: on");
        changed = true;
      }
      if (changed) console.log(CONFIG_APPLY_NOTE());
    });
  group
    .command("remove")
    .alias("rm")
    .description("Stop indexing files with these extensions as plain text (.txt always is while indexText is on)")
    .argument("<extensions...>", "extensions to remove, with or without the dot")
    .option(...REPO_OPT)
    .action((entries: string[], opts: { repo?: string }) => {
      const repo = repoOf(opts);
      const { removed, missing } = removeDirEntries(repo, key, entries);
      for (const e of removed) console.log(`✓ removed ${e}`);
      for (const e of missing) {
        console.error(
          e === ".txt"
            ? `· .txt is always plain text — \`${cmd("graft config index-text off")}\` stops indexing text files`
            : `· ${e} is not in ${key} — \`${cmd(`graft config ${name} list`)}\` shows what is`,
        );
      }
      if (removed.length) console.log(CONFIG_APPLY_NOTE());
      if (missing.length && !removed.length) process.exitCode = 1;
    });
  group
    .command("clear")
    .description("Remove every added extension, so only .txt files are plain text")
    .option(...REPO_OPT)
    .action((opts: { repo?: string }) => {
      const repo = repoOf(opts);
      const cleared = clearDirEntries(repo, key);
      if (!cleared.length) {
        console.log(`${key} was already empty`);
        return;
      }
      console.log(`✓ removed ${cleared.length} extension${cleared.length === 1 ? "" : "s"}: ${cleared.join(", ")} — only .txt files are plain text now`);
      console.log(CONFIG_APPLY_NOTE());
    });
}
flagCommand("follow-submodules", "followSubmodules", "index initialized Git submodules into this repo's graph");
flagCommand(
  "follow-nested-repos",
  "followNestedRepos",
  "index nested Git clones this repo's index does not track into one graph",
);
textExtensionCommands(
  flagCommand(
    "index-text",
    "indexText",
    "index plain-text files (.txt, plus the extensions `add` names), cut into chunks with their own line spans",
  ),
);

/** What the `api url` / `api key` / `model` / `effort` commands read and write through. */
function settingDeps(): SettingDeps {
  return {
    store: userEnvStore(),
    env: process.env,
    platform: process.platform,
    config: cliConfig(),
    cwd: process.cwd(),
    out: (l) => console.log(l),
    err: (l) => console.error(l),
    prompt: process.stdin.isTTY && process.stdout.isTTY ? terminalPrompter() : undefined,
  };
}

const SAVED_WHERE =
  "saved as a user environment variable (Windows: HKCU\\Environment; macOS/Linux: ~/.graft/env.sh, sourced from your shell profile)";

const apiCommand = grouped(program.command("api"), GROUP.setup).description(
  "Show or set the LLM endpoint `graft build --deep` uses: `api url` (GRAFT_BASE_URL) and `api key` (GRAFT_API_KEY)",
);

apiCommand
  .command("url")
  .description(`Show or set GRAFT_BASE_URL, the LLM endpoint for \`graft build --deep\` — ${SAVED_WHERE}`)
  .argument("[url]", `new base URL, e.g. ${DATABRICKS_BASE_URL} (omit to show it, and to be prompted in a terminal)`)
  .option("--unset", "remove the saved value")
  .option("--no-verify", "skip the check against the endpoint after saving")
  .action(async (value: string | undefined, opts: SettingOptions) => {
    process.exitCode = await runSettingCommand("url", value, opts, settingDeps());
  });

apiCommand
  .command("key")
  .description(`Show (masked) or set GRAFT_API_KEY, the key for the LLM endpoint — ${SAVED_WHERE}`)
  .argument("[key]", "new API key (omit to be prompted with hidden input, which keeps it out of your shell history)")
  .option("--unset", "remove the saved value")
  .option("--no-verify", "skip the check against the endpoint after saving")
  .action(async (value: string | undefined, opts: SettingOptions) => {
    process.exitCode = await runSettingCommand("key", value, opts, settingDeps());
  });

grouped(program.command("model"), GROUP.setup)
  .description(
    `Show or set GRAFT_MODEL, the model \`graft build --deep\` uses — in a terminal, pick from the models the endpoint serves, then a thinking effort it accepts; ${SAVED_WHERE}`,
  )
  .argument("[id]", "new model id, e.g. claude-haiku-5.5 (omit to show it, and to pick one in a terminal)")
  .option("--list", "list the models the endpoint serves (mid-tier first) and exit")
  .option("--unset", "remove the saved value")
  .option("--no-verify", "skip the checks against the endpoint after saving (and the thinking effort step)")
  .action(async (value: string | undefined, opts: SettingOptions) => {
    process.exitCode = await runSettingCommand("model", value, opts, settingDeps());
  });

grouped(program.command("effort"), GROUP.setup)
  .description(
    `Show or set GRAFT_REASONING_EFFORT, the thinking / reasoning effort \`graft build --deep\` asks the model for — in a terminal, pick from the levels the model accepts; ${SAVED_WHERE}`,
  )
  .argument("[level]", "none, minimal, low, medium, high, xhigh or max — the model decides which it takes; \"default\" sends none, the model's own default (omit to show it, and to pick one in a terminal)")
  .option("--list", "ask the model which levels it accepts and exit")
  .option("--unset", "remove the saved value: graft's default, high where the model takes it, else the model's own default")
  .option("--no-verify", "save without asking the model whether it accepts the level")
  .action(async (value: string | undefined, opts: SettingOptions) => {
    process.exitCode = await runEffortCommand(value, opts, settingDeps());
  });

// `graft env`: every environment variable graft reads that a person would set,
// saved as a user environment variable the same way `graft api key` saves its
// own (src/env-cli.ts). Each also has its own command (`graft files store`, …),
// registered below once `prices` exists.
const envCommand = grouped(program.command("env"), GROUP.setup).description(
  "List every environment variable graft reads with the command that sets it, or show, set and remove one by its name — " +
    SAVED_WHERE,
);

function envDeps(): EnvDeps {
  return {
    store: userEnvStore(),
    env: process.env,
    platform: process.platform,
    out: (l) => console.log(l),
    err: (l) => console.error(l),
    prompt: process.stdin.isTTY && process.stdout.isTTY ? terminalPrompter() : undefined,
  };
}

envCommand
  .command("list")
  .description("Show every variable graft reads, with the command that sets it, what it does, its default, and its value here and saved")
  .option("--set", "only the variables set in this terminal or saved")
  .option("--json", "machine-readable output (secrets masked)")
  .action((opts: { set?: boolean; json?: boolean }) => {
    process.exitCode = runEnvList(envDeps(), { setOnly: opts.set, json: opts.json });
  });

envCommand
  .command("get")
  .description("Show one variable: what it does, this terminal's value, the saved value, its default and what it accepts")
  .argument("<name>", "variable name, e.g. GRAFT_PROFILE_STORE (case-insensitive)")
  .action((name: string) => {
    process.exitCode = runEnvGet(name, envDeps());
  });

envCommand
  .command("set")
  .description("Save a variable by its name for every new terminal: the same as its own command with that value")
  .argument("<name>", "variable name, e.g. GRAFT_PROFILE_STORE (case-insensitive)")
  .argument("[value]", "new value, as its own command takes it (on/off for a switch); omit for a secret to type it hidden")
  .action(async (name: string, value: string | undefined) => {
    process.exitCode = await runEnvSet(name, value, envDeps());
  });

envCommand
  .command("unset")
  .alias("rm")
  .description("Remove a saved variable, so its default applies again in new terminals")
  .argument("<name>", "variable name (case-insensitive)")
  .action((name: string) => {
    process.exitCode = runEnvUnset(name, envDeps());
  });

const pricesCommand = grouped(program.command("prices"), GROUP.setup).description(
  "Show or update the local copy of LiteLLM's model price catalog, which prices savings for models graft's built-in table does not list",
);

pricesCommand
  .command("update")
  .description(
    `Download LiteLLM's public model price catalog (one anonymous GET, nothing about you or your models is sent) and store it in ${priceCatalogPath()}`,
  )
  .action(async () => {
    // Shown before the download, outside the try, so it is printed even when the download fails
    console.log(priceUpdateNotice().join("\n"));
    try {
      const { catalog, path } = await updatePriceCatalog();
      const count = Object.keys(catalog.models).length;
      console.log(`✓ stored LiteLLM prices for ${count} models in ${path}`);
      console.log(
        `  used to price savings for models graft's built-in table does not list, until the next \`${cmd("graft prices update")}\``,
      );
    } catch (e) {
      console.error(`✗ ${cmd("graft prices update")}: ${e instanceof Error ? e.message : String(e)}`);
      console.error("  any previously stored prices are unchanged");
      process.exitCode = 1;
    }
  });

pricesCommand
  .command("status")
  .description("Show whether a local price catalog is stored, how old it is, and optionally what it lists for one model")
  .argument("[model]", "a model id to look up, e.g. claude-opus-4-5")
  .action((model: string | undefined) => {
    const s = priceCatalogStatus();
    const days = (n: number) => `${n} day${n === 1 ? "" : "s"} ago`;
    if (s.state === "missing") {
      console.log(`no local model prices (${s.path}) — run \`${cmd("graft prices update")}\` to fetch them from LiteLLM`);
    } else {
      const when = `fetched ${s.fetchedAt!.slice(0, 10)}, ${days(s.ageDays!)}`;
      console.log(`local model prices: ${s.models} models from LiteLLM, ${when} (${s.path})`);
    }
    if (s.bundled) {
      console.log(
        `bundled model prices: ${s.bundled.models} models from LiteLLM, shipped with graft, ` +
          `fetched ${s.bundled.fetchedAt.slice(0, 10)}, ${days(s.bundled.ageDays)}`,
      );
    }
    const auto = autoPricesState();
    const autoWhy = {
      off: `off (\`${cmd("graft prices auto on")}\` turns it on)`,
      explicit: `on (\`${cmd("graft prices auto")}\`)`,
      installer: `on (you chose automatic price updates in the installer${auto.date ? ` on ${auto.date}` : ""}; \`${cmd("graft prices auto off")}\` turns it off)`,
      "no-consent": `off (not chosen in the installer; \`${cmd("graft prices auto on")}\` turns it on)`,
    }[auto.why];
    console.log(`automatic update when a model has no known price: ${autoWhy}`);
    if (model) {
      const builtin = listRate({ id: model, confidence: "certain" });
      if (builtin && !builtin.catalogFetchedAt) {
        console.log(`${model}: $${builtin.usdPerMtok}/Mtok input (graft's built-in table)`);
      } else if (builtin) {
        const c = catalogPrice(model);
        const cache = [
          c?.cacheRead !== undefined ? `cache read $${c.cacheRead}/Mtok` : "",
          c?.cacheWrite !== undefined ? `cache write $${c.cacheWrite}/Mtok` : "",
        ].filter(Boolean);
        const from = c?.bundled ? "LiteLLM catalog bundled with graft" : "local LiteLLM catalog";
        console.log(`${model}: $${builtin.usdPerMtok}/Mtok input${cache.length ? `, ${cache.join(", ")}` : ""} (${from})`);
      } else {
        console.log(`${model}: no known price`);
      }
    }
  });

// One command per environment variable, under the group it belongs to (src/env-cli.ts):
// `graft files store`, `graft refresh auto`, `graft api retries`, `graft prices file`, …
// `api url`, `api key` and `model` are the ones above, which also verify the endpoint.
{
  const groups = new Map<string, Command>([
    ["api", apiCommand],
    ["prices", pricesCommand],
  ]);
  for (const [name, g] of Object.entries(ENV_GROUPS)) groups.set(name, grouped(program.command(name), GROUP.setup).description(g.title));
  apiCommand.description(API_GROUP_TITLE);
  for (const v of ENV_VARS) {
    if (v.builtin) continue;
    const [groupName, sub] = v.command.split(" ") as [string, string];
    groups
      .get(groupName)!
      .command(sub)
      .description(v.title)
      .argument(argumentTerm(v), `new value: ${choices(v)} (omit to show the current one)`)
      .option("--unset", `remove the saved value (then: ${v.unset})`)
      .action(async (value: string | undefined, opts: { unset?: boolean }) => {
        process.exitCode = await runVarCommand(v, value, opts, envDeps());
      });
  }
  // Not a variable: moves every repo's generated files to a new folder and saves
  // it in ~/.graft/settings.json (src/context/store-location.ts).
  groups
    .get("files")
    ?.command("location")
    .description(
      "Choose the folder every repo's generated files are kept in (default ~/.graft/repos), and move the ones already there; " +
        "checks the destination has room first",
    )
    .argument("[folder]", "new parent folder for every repo's <name>-<hash> folder (omit to show the current one)")
    .option("--default", "move everything back to ~/.graft/repos and use the default again")
    .option("--dry-run", "show what would move and the space needed, change nothing")
    .option("--from <folder...>", "also move repo folders from this old location")
    .action((value: string | undefined, opts: { default?: boolean; dryRun?: boolean; from?: string[] }) => {
      process.exitCode = runLocationCommand(value, opts, {
        env: process.env,
        home: homedir(),
        cwd: process.cwd(),
        platform: process.platform,
        store: userEnvStore(),
        out: (l) => console.log(l),
        err: (l) => console.error(l),
      });
    });
}

grouped(program.command("staleness"), GROUP.setup)
  .description(
    "Show what % of a repo's node summaries are out of date (changed or new code) and whether `graft build --deep` is worth running yet, " +
      "judged against the deep-threshold ($0, no LLM)",
  )
  .argument(...DIR_ARG)
  .option("--top <n>", "list this many most-out-of-date files, worst first (0 = none)", "10")
  .option("--json", "output the report as JSON")
  .option(...NO_REFRESH_FLAG)
  .action(async (dirArg: string | undefined, opts: { top: string; json?: boolean; refresh?: boolean }) => {
    const top = Number(opts.top);
    if (!Number.isInteger(top) || top < 0) {
      console.error(`graft staleness: --top "${opts.top}" is not a whole number of files`);
      process.exit(1);
    }
    const dir = queryRoot(dirArg);
    const globalDir = program.opts<GlobalOpts>().dir;
    // Refresh like any query, so edits since the last build count as changed or
    // new; but not via refreshBefore, whose nudge would only repeat this report.
    const ws = readWorkspace(dir, globalDir);
    const disabled = opts.refresh === false;
    const r = ws
      ? await ensureFreshChildren(dir, ws.children, { contextDir: globalDir, disabled })
      : await ensureFreshGraph(dir, { contextDir: globalDir, disabled });
    const note = refreshNote(r);
    if (note) console.error(note);
    // The threshold below would otherwise fall back to the default without a word.
    for (const w of settingsWarnings(dir)) console.error(w);
    const report = stalenessReport(dir, { contextDir: globalDir, children: ws?.children, top });
    console.log(opts.json ? JSON.stringify(report, null, 2) : formatStalenessReport(report));
  });

// Under trail this is part of `status`; the old name still runs, unlisted.
program
  .command("stats", { hidden: TRAIL })
  .description(`Show this agent session's ${brand()}-vs-source usage mix and tokens saved`)
  .argument(...DIR_ARG)
  .option("--json", "output the session stats as JSON")
  .action((dirArg: string | undefined, opts: { json?: boolean }) => {
    // Reads local session JSON only — no graph, no network. This is how a Cursor
    // user (no statusline) sees the numbers the Claude Code bar would show, and it
    // works under DO_NOT_TRACK because it never touches telemetry.
    const dir = queryRoot(dirArg);
    const s = latestSession(dir);
    if (opts.json) {
      console.log(JSON.stringify(s, null, 2));
      return;
    }
    console.log(formatSessionStats(s, sessionInputRate(dir)));
  });

program
  .command("models")
  .description(
    "Price this session's saved tokens under every model your agent offers — the answer when nothing named the model you actually ran",
  )
  .argument(...DIR_ARG)
  .option("--tokens <n>", "price this many saved tokens instead of the session's total")
  .option("--json", "output the model list and values as JSON")
  .action((dirArg: string | undefined, opts: { tokens?: string; json?: boolean }) => {
    const dir = queryRoot(dirArg);
    const parsed = opts.tokens === undefined ? NaN : Number(opts.tokens);
    if (opts.tokens !== undefined && (!Number.isFinite(parsed) || parsed < 0)) {
      console.error(`✗ --tokens takes a non-negative number, got "${opts.tokens}"`);
      process.exit(1);
    }
    const saved = Number.isFinite(parsed) ? parsed : latestSession(dir)?.savedTokens ?? 0;
    const host = readHostModels();
    if (opts.json) {
      console.log(JSON.stringify({ savedTokens: saved, ...(host ?? { host: null, path: null, models: [] }) }, null, 2));
      return;
    }
    console.log(formatModelPrices(host, saved));
  });

program
  .command("savings")
  .description(
    "Cumulated savings for this repo (or, with --all, every repo graft has been used in), per model — all time, or for one period: `graft savings 2026`, `graft savings 2026-09`, `graft savings 2026-09-08`",
  )
  .argument("[period]", "yyyy | yyyy-mm | yyyy-mm-dd (default: every day on record)")
  .argument(...DIR_ARG)
  .option("-a, --all", "every folder graft has recorded savings in on this machine, per repo and per model, in total (listed in ~/.graft/repos.json)")
  .option("--discover", "with --all: look again for repos with savings from before graft kept the list, in the folders your agents (Claude Code, Kilo, VS Code/Cursor/Windsurf, JetBrains, Codex) have worked in (done automatically the first time)")
  .option("--no-discover", "with --all: read only the folders already listed; never look for others")
  .option("--last", "the graft calls of the latest turn in this repo and the tally to close a reply with, for when a savings line was cut out of the output")
  .option("--json", "output the rolled-up savings as JSON")
  .addHelpText(
    "after",
    // Under graft, these examples and the pricing note are part of the command's entry.
    !TRAIL ? "" : [
      "",
      "Examples:",
      "  graft savings              every day on record, per model and in total",
      "  graft savings 2026         that year",
      "  graft savings 2026-09      that month",
      "  graft savings 2026-09-08   that day",
      "  graft savings --all        every repo graft has been used in, added up",
      "  graft savings --all 2026   the same, for one period",
      "  graft savings --last       the latest turn's graft calls and the tally to report",
      "",
      "Dollars appear per model wherever a rate is known — this repo's own billing when",
      "the host reports it, else the model's list price. A model with no price at all is",
      "reported in saved input tokens alone, never at a guessed rate.",
      "",
      "Each repo's savings stay in that repo (graft/.cache/savings.json); --all reads the",
      "folders listed in ~/.graft/repos.json, which graft notes the first time it records",
      "a saving in a repo (or `graft savings` is run there). Each repo keeps its own rate.",
      "The first --all also looks through the folders your agents have worked in (Claude",
      "Code, Kilo, VS Code/Cursor/Windsurf, JetBrains, Codex) for savings recorded before",
      "the list existed; `graft savings --all --discover` looks again.",
    ].join("\n"),
  )
  .action((periodArg: string | undefined, dirArg: string | undefined, opts: { json?: boolean; all?: boolean; discover?: boolean; last?: boolean }) => {
    // A lone argument is a period when it looks like a date and the repo
    // otherwise — `graft savings ../api` must not be read as a malformed date,
    // and `graft savings 2026-13` must not be read as a directory.
    let period = periodArg;
    let dirName = dirArg;
    if (opts.last) {
      // The recovery path for an agent that cut the savings line out of graft's
      // output: this turn's calls, and the tally summed from the footers' own
      // figures. A period makes no sense here, so a lone argument is the repo.
      if (opts.all) {
        console.error("✗ --last reads one repo's latest turn — drop --all");
        process.exit(1);
      }
      if (period !== undefined && (dirName !== undefined || isPeriod(period))) {
        console.error(`✗ --last takes no period (${period})`);
        process.exit(1);
      }
      const calls = readRecentCalls(queryRoot(period ?? dirName));
      // This agent's own turn: another agent's calls in the same repo are not it.
      const caller = callerKey("cli");
      if (opts.json) {
        const turn = lastTurnCallsBy(calls, caller);
        console.log(JSON.stringify({ calls: turn, tally: turn.length ? summedTally(turn) : null }, null, 2));
        return;
      }
      console.log(formatLastCalls(calls, new Date(), caller));
      return;
    }
    if (period !== undefined && !isPeriod(period)) {
      if (dirName !== undefined || /^[\d-]+$/.test(period)) {
        console.error(`✗ not a period: ${period} — expected yyyy, yyyy-mm or yyyy-mm-dd`);
        process.exit(1);
      }
      dirName = period;
      period = undefined;
    }
    if (opts.all) {
      if (dirName !== undefined) {
        console.error(`✗ --all reads every registered repo — drop the directory (${dirName})`);
        process.exit(1);
      }
      // Fold in the repo we're standing in, in case its ledger predates the
      // registry. No walk-up message: --all is not answering for this folder.
      const here = nearestGraftRoot(process.cwd(), program.opts<GlobalOpts>().dir).root;
      registerExistingLedger(here);
      // Repos where graft recorded savings before the registry existed are
      // found through the agent hosts' own lists of the folders they have
      // worked in. Once is enough: every saving since registers its repo
      // itself. `--discover` scans again; `--no-discover` never scans.
      const registryFile = repoRegistryPath();
      const scan = opts.discover === true || (opts.discover !== false && !readRepoRegistry(registryFile).discoveredAt);
      if (scan) {
        const added = registerDiscovered(knownFolders().map((f) => f.path), { file: registryFile });
        if (added.length > 0 && !opts.json) {
          console.error(`${tag()} found savings from before this version in ${added.length} more repo${added.length === 1 ? "" : "s"} (from your agents' recent folders)`);
        }
      }
      const all = aggregateAllSavings(period, registryFile);
      if (opts.json) {
        console.log(JSON.stringify(all, null, 2));
        return;
      }
      console.log(formatAllSavingsReport(all));
      return;
    }
    // Local ledger JSON only — no graph, no network, same as `graft stats`.
    const dir = queryRoot(dirName);
    // A repo used before cross-repo totals existed joins `graft savings --all`
    // the first time anyone looks at its savings.
    registerExistingLedger(dir);
    const report = aggregateSavings(readLedger(dir), period);
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    console.log(formatSavingsReport(report));
  });

program
  .command("viz", { hidden: TRAIL })
  .description("Serve an interactive visualization of the context graph (and graph.json when present)")
  .argument(...DIR_ARG)
  .option("-p, --port <port>", "port to serve on", "4400")
  .option("--no-open", "don't open the browser")
  .option("--export <dir>", "write one self-contained index.html instead of serving (for CI, GitHub Pages, or a build artifact)")
  .option("--title <text>", "subtitle shown beside the repo name in an exported page (e.g. \"PR #151\")")
  .option("--tabs <list>", "tabs the exported page offers, comma separated: context,code,outline (default: all three)")
  .action(async (dirArg: string | undefined, opts: { port: string; open: boolean; export?: string; title?: string; tabs?: string }) => {
    // Flags are checked before the repository is: a typo'd `--tabs` is a mistake
    // in the command the caller just typed, and telling them to go build an index
    // first sends them off to fix the wrong thing.
    const tabs = parseTabs(opts.tabs);
    const dir = await noteQuery(queryRoot(dirArg), { autoPrices: false });
    const { existsSync } = await import("node:fs");
    const { resolve, basename } = await import("node:path");
    const { spawn } = await import("node:child_process");
    const { fileURLToPath } = await import("node:url");
    const { contextDirFor } = await import("./context/node-file.js");
    const { startVizServer } = await import("./viz/serve.js");

    const root = resolve(dir);
    const globalOpts = program.opts<{ dir?: string }>();
    const contextDir = contextDirFor(root, globalOpts.dir);
    if (!existsSync(contextDir)) {
      console.error(`✗ no context graph at ${contextDir}: run \`${cmd("graft build --deep")}\` first`);
      process.exit(1);
    }
    const viewerDir = fileURLToPath(new URL("./viewer/", import.meta.url)); // prebuilt

    if (opts.export) {
      const { exportViz } = await import("./viz/export.js");
      const out = exportViz({
        contextDir,
        viewerDir,
        outDir: resolve(opts.export),
        repoName: basename(root),
        subtitle: opts.title,
        tabs,
      });
      const kb = Math.round(out.bytes / 1024);
      console.log(
        `${cmd("graft viz")} → ${out.file} (${kb} kB, ${out.contextNodes} concept nodes, ${out.codeNodes} code nodes)`,
      );
      return;
    }

    const srv = await startVizServer({
      contextDir,
      viewerDir,
      port: Number(opts.port),
      repoName: basename(root),
    });
    console.log(`${cmd("graft viz")} → ${srv.url}  (ctrl-c to stop)`);
    if (opts.open) {
      const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
      // windowsHide stays off: the browser is the window asked for (see util/browser.ts).
      spawn(opener, [srv.url], { stdio: "ignore", detached: true, shell: process.platform === "win32", windowsHide: false }).unref();
    }
  });

program
  .command("mcp", { hidden: TRAIL })
  .description("Serve the graph over MCP (stdio): exposes graft_find_code, graft_trace_calls, graft_find_all, graft_file_api, graft_repo_map and graft_check_freshness as tools")
  .argument(...DIR_ARG)
  // Trail cloud's workspace server: permanently off in this fork. Kept, out of --help, so an old
  // `mcp --brains` entry in an agent's config still starts and answers that the cloud is disabled.
  .addOption(new Option("--brains", "Trail cloud: disabled in this fork").hideHelp())
  .action(async (dirArg: string | undefined, opts: { brains?: boolean }) => {
    const { startMcpServer } = await import("./mcp/server.js");
    if (opts.brains) {
      startMcpServer(process.cwd(), undefined, currentVersion, { brainsOnly: true });
      return;
    }
    const dir = await noteQuery(queryRoot(dirArg), { autoPrices: false });
    const globalOpts = program.opts<{ dir?: string }>();
    startMcpServer(dir, globalOpts.dir, currentVersion);
  });

grouped(program.command("callers"), GROUP.find)
  .description(
    "Who calls/references a symbol ($0, no LLM). --direction out gives callees (what it calls); --depth N (or all) walks transitively for full blast radius",
  )
  .argument("<symbol>", "bare name, qualified (Class.method), or package-qualified (pkg.Fn)")
  .argument(...DIR_ARG)
  .option("--direction <in|out>", 'edge direction: "in" = callers (default), "out" = callees')
  .option("-d, --depth <n>", 'walk transitively up to N hops for blast radius, or "all" for the full connected closure (default 1)')
  .option("--in <path>", "narrow matches to nodes at or under this path prefix")
  .option("--json", "output as JSON")
  .option(...NO_REFRESH_FLAG)
  .action(
    async (
      symbol: string,
      dirArg: string | undefined,
      opts: { direction?: string; depth?: string; in?: string; json?: boolean; refresh?: boolean },
    ) => {
      const dir = await noteQuery(queryRoot(dirArg));
      await refreshBefore(dir, opts);
      const globalOpts = program.opts<{ dir?: string }>();
      if (!opts.json && readWorkspace(dir, globalOpts.dir)) {
        await relinkBefore(dir, globalOpts.dir, opts);
        runWorkspaceCallers(dir, globalOpts.dir, symbol, {
          direction: opts.direction === "out" ? "out" : "in",
          depth: opts.depth
            ? (/^(all|full|max)$/i.test(opts.depth) ? Number.POSITIVE_INFINITY : Number(opts.depth))
            : undefined,
          in: opts.in,
        });
        return;
      }
      const { runCallersCommand } = await import("./graph/traverse-cli.js");
      runCallersCommand(symbol, dir, {
        direction: opts.direction,
        depth: opts.depth,
        in: opts.in,
        json: opts.json,
        globalDir: globalOpts.dir,
      });
    },
  );

grouped(program.command("blast"), GROUP.ci)
  .description(
    "Blast radius of a diff: what depends on the lines this change touched ($0, no LLM). " +
      "Built for CI: `--format markdown` is a PR comment with a Mermaid diagram.",
  )
  .argument(...DIR_ARG)
  .option("--base <ref>", "diff against this ref's merge base with HEAD (e.g. origin/main); default: the working tree vs HEAD")
  .option("-d, --depth <n>", 'hops to walk over incoming edges, or "all" for the full closure (default 2)')
  .option("--format <fmt>", "text (default) | markdown | mermaid | json")
  .option("--name", "name the affected areas with one cached LLM call (needs GRAFT_API_KEY); without it, areas are named after their hub symbol")
  .option("--export-viz <dir>", "also write the interactive page for this radius (one self-contained index.html, for CI, GitHub Pages, or an artifact)")
  .option("--title <text>", "subtitle beside the repo name on the exported page (e.g. \"PR #171\")")
  .option("--no-owners", "do not suggest who to tag (by default, git history names the people behind each affected area)")
  .option("--pr-author <who...>", "GitHub login, git name or email of the PR author, so they are left out of their own suggestions")
  .option(...NO_REFRESH_FLAG)
  .action(async (dirArg: string | undefined, opts: { base?: string; depth?: string; format?: string; name?: boolean; exportViz?: string; title?: string; owners?: boolean; prAuthor?: string[]; refresh?: boolean }) => {
    const dir = await noteQuery(queryRoot(dirArg));
    await refreshBefore(dir, opts);
    const { runBlastCommand } = await import("./blast/blast-cli.js");
    await runBlastCommand(dir, {
      base: opts.base,
      depth: opts.depth,
      format: opts.format,
      name: opts.name,
      exportViz: opts.exportViz,
      title: opts.title,
      owners: opts.owners,
      prAuthor: opts.prAuthor,
      globalDir: program.opts<GlobalOpts>().dir,
    });
  });

grouped(program.command("grep"), GROUP.find)
  .description("Regex search over indexed files, hits grouped by enclosing symbol and ranked by coupling ($0, no LLM)")
  .argument("<pattern>", "regex pattern (or literal string with --fixed)")
  .argument(...DIR_ARG)
  .option("-i, --ignore-case", "case-insensitive match")
  .option("--fixed", "treat pattern as a literal string, not a regex")
  .option("--in <path>", "narrow to files at or under this path prefix")
  .option("--json", "output as JSON")
  .option(...NO_REFRESH_FLAG)
  .action(
    async (
      pattern: string,
      dirArg: string | undefined,
      opts: { ignoreCase?: boolean; fixed?: boolean; in?: string; json?: boolean; refresh?: boolean },
    ) => {
      const dir = await noteQuery(queryRoot(dirArg));
      await refreshBefore(dir, opts);
      const globalOpts = program.opts<{ dir?: string }>();
      if (readWorkspace(dir, globalOpts.dir)) {
        await relinkBefore(dir, globalOpts.dir, opts);
        runWorkspaceGrep(dir, globalOpts.dir, pattern, {
          ignoreCase: opts.ignoreCase, fixed: opts.fixed, in: opts.in, json: opts.json,
        });
        return;
      }
      const { runGrepCommand } = await import("./search/grep-cli.js");
      runGrepCommand(pattern, dir, {
        ignoreCase: opts.ignoreCase,
        fixed: opts.fixed,
        in: opts.in,
        json: opts.json,
        globalDir: globalOpts.dir,
      });
    },
  );

grouped(program.command("map"), GROUP.find)
  .description(
    "Token-budgeted repo orientation: directory clusters, per-directory hubs, and global hotspots from the wiring graph ($0, no LLM)",
  )
  .argument(...DIR_ARG)
  .option("--max-dirs <n>", "max directory entries shown, rest counted into dropped (default 16)")
  .option("--json", "output as JSON")
  .option(...NO_REFRESH_FLAG)
  .action(async (dirArg: string | undefined, opts: { json?: boolean; maxDirs?: string; refresh?: boolean }) => {
    const dir = await noteQuery(queryRoot(dirArg));
    const root = resolve(dir);
    const globalOpts = program.opts<{ dir?: string }>();
    let maxDirsW: number | undefined;
    if (opts.maxDirs !== undefined) {
      const n = parseInt(opts.maxDirs, 10);
      if (!Number.isFinite(n) || n <= 0) {
        console.error(`✗ --max-dirs must be a positive integer, got "${opts.maxDirs}"`);
        process.exit(1);
        return;
      }
      maxDirsW = n;
    }
    await refreshBefore(dir, opts); // after arg validation: a bad flag shouldn't cost a rebuild
    if (!opts.json && readWorkspace(root, globalOpts.dir)) {
      await relinkBefore(dir, globalOpts.dir, opts);
      runWorkspaceMap(root, globalOpts.dir, { maxDirs: maxDirsW });
      return;
    }
    const { buildRepoMap, formatRepoMap } = await import("./graph/map.js");
    const contextDir = contextDirFor(root, globalOpts.dir);
    const graph = loadGraphCached(contextDir);
    if (!graph) {
      console.error(`✗ no graph: run ${cmd("graft build")} first`);
      process.exit(1);
      return;
    }
    const map = buildRepoMap(graph, { maxDirs: maxDirsW });
    if (opts.json) {
      console.log(JSON.stringify(map, null, 2));
      return;
    }
    process.stdout.write(formatRepoMap(map));
  });

grouped(program.command("languages"), GROUP.setup)
  .description(
    "List every programming language graft indexes and its level of support on this install (full, broad, symbols, structural, …), " +
      "with what each level extracts ($0, no repo needed)",
  )
  .option("--json", "output the languages as JSON")
  .action(async (opts: { json?: boolean }) => {
    const { formatLanguageSupport, languageSupport, warmLanguageSupport } = await import("./graph/languages.js");
    await warmLanguageSupport();
    const rows = languageSupport(readPackageName(import.meta.url));
    if (opts.json) {
      console.log(JSON.stringify(rows, null, 2));
      return;
    }
    process.stdout.write(formatLanguageSupport(rows, brand()));
  });

// `graft parts`: the parts a repository too big for one map was built in, by
// the names `--in <part>/` and a prompt take (graph/parts-list.ts). Reads only
// the index and each part's file stats: no refresh, no graph loaded.
grouped(program.command("parts"), GROUP.setup)
  .description(
    "List the parts a repository too big for one map was built in (graft build --all-parts), each by the path " +
      "from the repo root that names it with --in <part>/ or in a prompt, with its files, map size and build time",
  )
  .argument("[dir]", "the repository, or any folder in it or in one of its parts (default: the current folder)")
  .option("--json", "output the parts as JSON, with the folder each part's map is kept in")
  .action(async (dirArg: string | undefined, opts: { json?: boolean }) => {
    const { formatPartsReport, partsReport, partsRootFor } = await import("./graph/parts-list.js");
    const globalDir = program.opts<GlobalOpts>().dir;
    const { root, here } = partsRootFor(dirArg ?? process.cwd(), globalDir);
    const report = partsReport(root, globalDir, here);
    if (opts.json) console.log(JSON.stringify(report, null, 2));
    else if (report.kind === "none") process.stderr.write(formatPartsReport(report));
    else process.stdout.write(formatPartsReport(report));
    if (report.kind === "none") process.exitCode = 1;
  });

// `graft find-command <keyword>`: the commands whose name or description holds a
// word, each with its full help entry. Hidden under trail, which keeps its own help.
program
  .command("find-command", { hidden: TRAIL })
  .description("Search the commands for a keyword in their name or description, and show the full help of each one found")
  .argument("<keyword...>", "the word or phrase to look for (case-insensitive; several words are one phrase)")
  .action((words: string[]) => {
    const keyword = words.join(" ");
    const helper = program.createHelp();
    // The same width `graft help` wraps to, so each entry reads exactly as it does there.
    helper.prepareContext({ helpWidth: process.stdout.isTTY ? process.stdout.columns : undefined });
    const report = formatCommandSearch(program, helper, keyword);
    if (!report) {
      console.error(`No command matches "${keyword.trim()}" in its name or description. Run \`${program.name()} help\` for every command.`);
      process.exit(1);
    }
    process.stdout.write(report);
  });

// `graft where`: where the map and settings of the current folder(s) are kept,
// above all in the profile store, whose folder names can't be guessed.
grouped(program.command("where"), GROUP.setup)
  .description(
    "Show where graft keeps the map and settings of this folder, or of each folder given: the folder in your profile " +
      "store, or inside the repo; a workspace folder lists each repo in it",
  )
  .argument("[dirs...]", "folders or repositories (default: the nearest ancestor with a map, else the current directory)")
  .option("--all", "list every repo folder in the profile store and the checkout each belongs to")
  .option("--json", "machine-readable output")
  .action(async (dirs: string[], opts: { all?: boolean; json?: boolean }) => {
    const { formatStoreFolders, formatWhereReport, listStoreFolders, whereReport } = await import("./context/where.js");
    const { profileStoreRoot } = await import("./context/profile-store.js");
    if (opts.all) {
      const storeRoot = profileStoreRoot();
      const folders = storeRoot ? listStoreFolders(storeRoot) : [];
      console.log(opts.json ? JSON.stringify({ storeRoot, folders }, null, 2) : formatStoreFolders(storeRoot, folders));
      return;
    }
    const roots = dirs.length ? dirs.map((d) => resolve(d)) : [queryRoot()];
    const report = whereReport(roots, program.opts<GlobalOpts>().dir);
    console.log(opts.json ? JSON.stringify(report, null, 2) : formatWhereReport(report));
  });

// `trail note`: what a session worked out, saved for the next person. Listed
// under trail; under graft it still runs, unlisted, for a teammate on graft in
// a repo where someone else set up trail.
grouped(program.command("note", { hidden: !TRAIL }), GROUP.memory)
  .description("Save what this session decided, tried and ruled out, as a learning in the repo's .trail/learnings/ (the text on stdin)")
  .requiredOption("--title <text>", "what the session was about, in a few words")
  .option("-m, --body <text>", "the learning itself, instead of stdin")
  .option("--personal", "about your own setup or habits, not the code: keep it in ~/.trail, out of the repo")
  .option("--always-follow", "the person says it must hold even if someone asks otherwise: Claude won't go against it (only on their word)")
  .option("--touches <list>", "comma-separated files or file#Symbol it's about (default: the files this session changed, in every repo it changed)")
  .option("--author <name>", "who wrote it (default: the first word of git config user.name)")
  .option("--minutes <n>", "what it took to work out, when the agent's transcript can't say")
  .option("--tokens <n>", "the same, in tokens")
  .option("--replaces <file>", "an earlier learning this one takes over from (its file name in .trail/learnings/); the old file stays")
  .option("--anyway", "save it even if trail's checks (names code, says why, not status, not a repeat) turn it away")
  .option("--json", "print the saved learning as JSON")
  .argument("[dir]", "repository root", ".")
  .action(async (dir: string, opts: NoteOptions) => {
    await runNoteCommand(resolve(dir), opts);
  });

// `trail skills` (design 1.7): the skills Trail kept for you, held ones to keep, offers and the switch; and
// `trail forget <name>`, the undo every save line names. The person-only ones refuse an agent (cli-skills.ts).
registerSkillCommands(program);
for (const c of program.commands) if (c.name() === "skills") grouped(c, GROUP.memory);

grouped(program.command("init"), GROUP.setup)
  .description(
    TRAIL
      ? "Wire trail into your agents: instruction files and MCP for each, plus hooks and a statusline for Claude Code"
      : "Wire Graft into the AI coding agents used with this repo (instruction files + MCP server; full hooks + statusline + MCP for Claude Code)",
  )
  .argument("[dir]", "target repo directory", ".")
  .option("--no-build", "skip building the graph (wire files only)")
  .option("--agents <ids...>", `only these agents (${hostIds().join(", ")}, claude), or auto: repo files for Claude Code, Cursor, Codex and OpenCode, plus files and laptop settings for the agents installed here`)
  .option("--all-agents", "write instruction files for every known agent, detected or not")
  .option("--no-agents", "Claude Code wiring only; skip other agents")
  .option("--list-agents", "list known agent ids and exit")
  .option("--no-mcp", "skip MCP server registration for other agents")
  .option("--no-hooks", "skip hook installation for other agents")
  .option("--no-statusline", "skip writing Claude Code statusLine (keep a user-defined one)")
  .option("--dry-run", "print every file init would touch, then exit without writing")
  .option("-y, --yes", "skip the picker and wire every detected agent (the pre-0.8 default)")
  .option("--no-global", "skip writes outside this repo (the ~/.codex/ config + hooks)")
  .option("--workspace <file>", "wire the folders of this VS Code .code-workspace file (default: the one in [dir], asking when there are several)")
  .option("--no-workspace", "ignore .code-workspace files and wire [dir] itself")
  .option("--verbose", "print every file written, the graph build's own output and the closing banner")
  // Trail cloud options: permanently off in this fork (they refuse with CLOUD_DISABLED below), so kept
  // only to give that answer, and left out of --help.
  .addOption(new Option("--connect <code>", "Trail cloud: disabled in this fork").hideHelp())
  .addOption(new Option("--pair <code>", "Trail cloud: disabled in this fork").hideHelp())
  .addOption(new Option("--server <url>", "Trail cloud: disabled in this fork").hideHelp())
  .option("--plain", "look back without asking Claude to name what it finds")
  .option("--look-back", "look back at your past sessions again, for what isn't kept or closed yet (the look-back is off unless TRAIL_NO_LOOK_BACK=0)")
  .action(async (dir: string, opts: InitOptions) => {
    if (opts.connect !== undefined && opts.pair !== undefined) {
      console.error("✗ --connect and --pair are two ways in: use the one your Trail page gave you");
      process.exitCode = 1;
      return;
    }
    // Both reach Trail cloud, which is permanently off: refuse before anything is sent or set up.
    if ((opts.connect !== undefined || opts.pair !== undefined || opts.server !== undefined) && !cloudEnabled()) {
      console.error(`✗ ${CLOUD_DISABLED}`);
      process.exitCode = 1;
      return;
    }
    if (opts.connect !== undefined) await runConnectInit(dir, opts);
    else await runInitCommand(dir, opts);
  });

// `trail init` prints this when there was no terminal to ask on (an agent ran
// it) or with --yes: the person picks what to keep from what the look-back
// found. An agent may run it only after the person answered (pre-bash checks).
program
  .command("keep", { hidden: true })
  .description("keep learnings `trail init` found: trail keep 1 3, or trail keep none")
  .argument("<numbers...>", "the numbers from the list init printed, or none")
  .action((numbers: string[]) => {
    // The CLI half of the keep check (src/init/keep.ts): it needs the receipt the PreToolUse half wrote.
    const r = keepCommand(numbers, process.env);
    for (const line of r.lines) console.error(line);
    if (r.code) process.exitCode = r.code;
  });

/** Everything on stdin, or "" when nothing is piped in. */
async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(typeof c === "string" ? Buffer.from(c) : c);
  return Buffer.concat(chunks).toString("utf8");
}

interface NoteOptions {
  title: string;
  body?: string;
  touches?: string;
  author?: string;
  minutes?: string;
  tokens?: string;
  json?: boolean;
  personal?: boolean;
  alwaysFollow?: boolean;
  replaces?: string;
  anyway?: boolean;
}

async function runNoteCommand(repo: string, opts: NoteOptions): Promise<void> {
  const body = (opts.body ?? (await readStdin())).trim();
  if (!opts.title.trim() || !body) {
    console.error(`✗ a learning needs a --title and a body, on stdin or with -m:`);
    console.error(`  ${cmd("graft note")} --title "What it was about" <<'EOF'`);
    console.error("  ## Decided\n  …\n  ## Tried and ruled out\n  …\n  ## Watch out\n  …\n  EOF");
    process.exitCode = 1;
    return;
  }
  const wholeNumber = (raw: string | undefined, flag: string): number | undefined => {
    if (raw === undefined) return undefined;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) {
      console.error(`✗ ${flag} takes a number, got "${raw}"`);
      process.exit(1);
    }
    return Math.round(n);
  };
  const minutes = wholeNumber(opts.minutes, "--minutes");
  const tokens = wholeNumber(opts.tokens, "--tokens");
  // What the session spent, from the agent's own transcript when there is one,
  // counted from where the work the note names first came up; the flags win,
  // since only the agent knows for sure where its task began.
  const named = [...(opts.touches?.split(",").map((t) => t.trim()).filter(Boolean) ?? []), ...mentionedFiles(repo, body)];
  const spent = currentSessionCost(repo, undefined, Date.now(), aboutTerms(body, named));
  const cost =
    minutes !== undefined || tokens !== undefined || spent
      ? { minutes: minutes ?? spent?.minutes, tokens: tokens ?? spent?.tokens }
      : undefined;
  // Which repos it goes to: the one it was saved from, plus any other the
  // session edited. Explicit --touches means just this repo.
  const targets = opts.touches
    ? [{ dir: repo, touches: opts.touches.split(",").map((t) => t.trim()).filter(Boolean) }]
    : noteTargets(repo, spent?.edited ?? [], spent?.startedAt, spent ? { read: spent.read } : undefined).map((t) => ({
        dir: t.dir,
        // Then the files the note names, then the ones the session only read.
        touches: [...new Set([...t.touches, ...mentionedFiles(t.dir, body), ...(t.read ?? [])])].slice(0, 10),
      }));
  // A touch is a file git tracks or one this session edited: never a file
  // that was just lying around (a token, a scratch file).
  const real = (dir: string, files: string[]): string[] => {
    const tracked = trackedFiles(dir, files.map((f) => f.split("#")[0]!));
    const edited = new Set((spent?.edited ?? []).map((f) => relative(dir, f).split("\\").join("/")));
    return files.filter((f) => tracked.has(f.split("#")[0]!) || edited.has(f.split("#")[0]!));
  };
  for (const t of targets) t.touches = real(t.dir, t.touches);
  const scope = opts.personal ? "personal" : "repo";
  const primary = targets[0]!;
  const existing = listNotes(primary.dir, { branches: false });
  let old: Note | undefined;
  if (opts.replaces) {
    const want = basename(opts.replaces.trim());
    old = findLearning(existing, want);
    if (!old) {
      console.error(`✗ --replaces: no learning named ${want} here. The names are the files in .trail/learnings/.`);
      process.exitCode = 1;
      return;
    }
  }
  // What `replaces:` holds is the old learning's id (learning-fields.ts), not its file name.
  const replaces = old?.id;
  const text = `${opts.title}\n${body}`;
  const gate = gateNote(
    {
      title: opts.title,
      body,
      personal: scope === "personal",
      files: real(primary.dir, [...new Set([...mentionedFiles(primary.dir, text), ...(opts.touches ? primary.touches : [])])]),
      namesSymbol: namesRepoSymbol(primary.dir, symbolCandidates(text)),
      touches: primary.touches,
      replaces,
    },
    liveLearnings(existing).filter((n) => (n.scope ?? "repo") === scope),
  );
  if (gate.problems.length && !opts.anyway) {
    console.error("✗ not saved yet:");
    for (const p of gate.problems) console.error(`  · ${p}`);
    console.error(`Fix it and run ${cmd("graft note")} again, or add --anyway if a check is wrong.`);
    process.exitCode = 1;
    return;
  }
  const author = opts.author?.trim() || noteAuthor(repo);
  const date = new Date().toISOString().slice(0, 10);
  const always = opts.alwaysFollow ? alwaysFollowBacked(repo, opts.title) : { ok: false as const };
  // Saved by `trail note`, which is how an agent saves: src says so, and no flag changes it.
  const earlier: Note[] = [];
  const saved: Note[] = [];
  for (const t of targets) {
    earlier.push(...listNotes(t.dir));
    // Always follow is a mark on the learning: written as kind guardrail (what older files and the cloud read), and
    // standing, so every session starts with it. Only on the person's word (always-follow-gate.ts).
    const mark = always.ok ? { kind: "guardrail" as const, standing: true } : {};
    saved.push(writeNote(t.dir, { title: opts.title, body, author, date, branch: currentBranch(t.dir), cost, touches: t.touches, replaces, src: "agent", ...mark }, scope));
  }
  const touches = targets.flatMap((t) => t.touches);
  track(
    "note_saved",
    { has_cost: String(cost?.tokens !== undefined || cost?.minutes !== undefined), touches_bucket: countBucket(touches.length), scope: saved[0]?.scope ?? scope },
    { repo },
  );

  if (opts.json) {
    console.log(JSON.stringify(saved.length === 1 ? saved[0] : saved, null, 2));
    return;
  }
  for (const n of saved) console.log(`✓ ${n.scope === "personal" ? "saved just for you" : "added to this repo"}${isAlwaysFollow(n) ? `, ${ALWAYS_FOLLOW}` : ""} · ${notePlace(n)}`);
  console.log(savedIdLine(saved));
  if (opts.alwaysFollow && !always.ok)
    console.log(
      `· not marked always follow: nothing the person typed this session says it must always hold. Saved as a learning; if they want it always followed, ask them, then save it again with --replaces ${saved[0]!.id} --always-follow`,
    );
  const note = saved[0]!;
  // Name a code file if the note touches one; docs are rarely what it's about.
  const about = touches.find((t) => !/\.(md|mdx|txt)$/i.test(t.split("#")[0]!)) ?? touches[0];
  const first = about ? ` that touches ${basename(about.split("#")[0]!)}` : "";
  const took = costLabel(note.cost);
  if (took && tokensWorthSaying(note.cost?.tokens)) {
    const reading = tokensLabel(readingTokens(note)).replace(" tokens", "");
    console.log(`· this ${took.replace(" to work out", " to figure out")}. the next session${first} gets it for ${reading}`);
  } else if (note.scope !== "personal") {
    console.log(`· the next session${first} starts from this, and gets to a PR ${PR_SPEEDUP}`);
  }
  // Learnings about the same files, from someone else: this one builds on theirs.
  const files = new Set(touches.map((t) => t.split("#")[0]));
  const prior = liveLearnings(earlier).find((n) => n !== old && n.author !== note.author && n.touches.some((t) => files.has(t.split("#")[0])));
  if (prior) console.log(`· builds on ${prior.author ? `${prior.author}'s` : "a"} learning from ${shortDate(prior.date)}`);
  if (!SECTIONS.some((s) => sectionLead(body, s.heading) !== null))
    console.log("· tip: learnings read best under ## Decided, ## Tried and ruled out and ## Watch out");
  for (const w of gate.warnings) console.log(`· ${w}`);
  if (old) console.log(`· takes over from ${noteName(old)}, which stays as the record`);
  const repoSaved = saved.filter((n) => n.scope === "repo");
  if (repoSaved.length) {
    // Who else works on these files, for the case for committing it.
    const lines = commitLines(note, teammatesOn(repo, [...files].filter((f): f is string => !!f)));
    console.log(`${lines.uncommitted} · git add ${repoSaved.map(notePlace).join(" ")}`);
    if (!process.stdout.isTTY && TRAIL)
      console.log(
        `[trail] Close your reply with one line, word for word. If this learning is committed by the end of your turn: ${lines.committed}\n` +
          `  If it isn't: ${commitAsk(note.title, about)}\n` +
          "  On a yes, commit it with the change: in the change's own commit when that isn't pushed yet.",
      );
  } else {
    console.log("· just for you: kept on this machine, out of the repo");
    if (!process.stdout.isTTY && TRAIL) console.log(`[trail] Close your reply with this line, word for word: ${PERSONAL_SAVED_LINE}`);
  }
  for (const t of targets) {
    rememberRepo(t.dir);
    maybeSyncInBackground(t.dir);
  }
  printLines(cloudLines(repo, { command: "note" }));
}

/** What the agent asks after saving a team learning it hasn't committed: who reads it, and when. */
export function commitAsk(title: string, about?: string): string {
  const when = about ? `when they open ${basename(about.split("#")[0]!)}` : "on their next session here";
  return `📝 Learning: "${title.replace(/"/g, "'")}" · your teammates' Claude reads it ${when}. Commit it with this change? (y/n)`;
}

/** Lines that close a command's output, with a blank line before them. */
function printLines(lines: string[]): void {
  if (lines.length) console.log(`\n${lines.join("\n")}`);
}

/** `graft init`'s flags, as commander hands them over. */
interface InitOptions { build?: boolean; agents?: string[]; allAgents?: boolean; listAgents?: boolean; mcp?: boolean; hooks?: boolean; statusline?: boolean; dryRun?: boolean; yes?: boolean; global?: boolean; verbose?: boolean; workspace?: string | false; connect?: string; pair?: string; server?: string; plain?: boolean; lookBack?: boolean }

/** The VS Code workspace to use (`ws: null` = `repo` itself), and the choice to save for later builds when one was made. */
interface CodeWorkspaceChoice {
  ws: { file: string; folders: string[] } | null;
  /** The workspace file relative to `repo`, or `false` for "none"; absent when nothing was decided. */
  remember?: string | false;
}

/**
 * Which VS Code workspace `init` wires (or `build` builds), if any: `--workspace <file>`, else
 * (for `build`) the choice saved here earlier, else the only `.code-workspace` in `repo`,
 * else — with several — the user's pick on a terminal. `ws: null` means none (wire `repo`
 * itself, as before); `undefined` means the user cancelled. Exits on an unusable `--workspace` file.
 */
async function chooseCodeWorkspace(
  repo: string,
  opts: Pick<InitOptions, "workspace" | "yes">,
  command: "init" | "build" = "init",
): Promise<CodeWorkspaceChoice | undefined> {
  if (opts.workspace === false) return { ws: null, remember: false };
  const verb = command === "init" ? "wire" : "build";
  const itself = `${command === "init" ? "wiring" : "building"} this folder itself`;
  const requested = typeof opts.workspace === "string";
  const toRemember = (f: string) => relative(repo, f).split("\\").join("/");
  let file: string | null = null;
  let remember: string | false | undefined;
  if (typeof opts.workspace === "string") {
    file = resolve(repo, opts.workspace);
    if (!existsSync(file)) {
      console.error(`✗ --workspace: ${file} not found`);
      process.exit(1);
    }
    remember = toRemember(file);
  } else {
    const saved = command === "build" ? readBuildConfig(repo)?.codeWorkspace : undefined;
    if (saved === false) return { ws: null };
    if (typeof saved === "string") {
      const path = resolve(repo, saved);
      if (existsSync(path)) {
        file = path;
        console.error(`· using ${saved}, the VS Code workspace chosen here before — pass --workspace <file> or --no-workspace to change`);
      } else {
        console.error(`⚠ ${saved}, the VS Code workspace chosen here before, is gone`);
      }
    }
    if (file === null) {
      const found = findCodeWorkspaces(repo);
      if (found.length === 0) return { ws: null };
      // Even a single workspace is asked about: wiring its folders instead of
      // this directory is a different outcome, so it's never assumed.
      if (process.stdin.isTTY && process.stderr.isTTY && !opts.yes) {
        const picked = await promptCodeWorkspace(describeCodeWorkspaces(found), repo, {}, command);
        if (picked === undefined) return undefined;
        if (picked === null) return { ws: null, remember: false };
        file = picked;
        remember = toRemember(picked);
      } else {
        const what = found.length === 1 ? "a VS Code workspace" : `${found.length} VS Code workspaces`;
        console.error(
          `· found ${what} here (${found.map((f) => basename(f)).join(", ")}) — ${itself}; pass --workspace <file> to ${verb} its folders`,
        );
        return { ws: null };
      }
    }
  }

  let read;
  try {
    read = readCodeWorkspaceFolders(file);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    if (requested) {
      console.error(`✗ --workspace: can't read ${file} (${why})`);
      process.exit(1);
    }
    console.error(`⚠ can't read ${basename(file)} (${why}) — ${itself}`);
    return { ws: null };
  }
  for (const m of read.missing) console.error(`⚠ ${basename(file)}: folder ${m} not found — skipped`);
  for (const u of read.unsupported) console.error(`⚠ ${basename(file)}: ${u} is not a local folder — skipped`);
  if (read.folders.length === 0) {
    if (requested) {
      console.error(`✗ --workspace: ${file} lists no existing folders`);
      process.exit(1);
    }
    console.error(`⚠ ${basename(file)} lists no existing folders — ${itself}`);
    return { ws: null };
  }
  return { ws: { file, folders: read.folders }, remember };
}

/** What `init --connect` and `--pair` hear from a run of init, as it happens: the stages the web page ticks off. */
interface InitProgress {
  mapped?(m: { nodes: number; edges: number; files: number }): void;
  /** What init learned this run (team and personal), and how many past sessions it read; `notes` is empty when it learned nothing new. */
  learned?(l: { notes: Array<{ note: Note; sessions?: number }>; sessions: number }): void;
}

/**
 * `--server <url>` on `init --connect` and `--pair`: the Trail that gave the
 * code, for the rest of this run (`useServer`, never the environment). False,
 * after saying why, when it isn't a URL.
 */
function useServerOption(raw: string | undefined): boolean {
  if (raw === undefined || !raw.trim()) return true;
  const server = serverUrl(raw);
  if (!server) {
    console.error("✗ --server takes a URL, like https://dev.trailhq.com");
    process.exitCode = 1;
    return false;
  }
  useServer(server);
  return true;
}

/**
 * What `init --pair` hears from init, as the onboarding page's steps: the map
 * is done when `mapped` fires, the past sessions when `learned` does. Nothing
 * to say for a run that read no sessions (that step is already marked).
 */
function pairProgress(pair: PairRun, readsSessions = false): InitProgress {
  return {
    mapped: (m) => pair.phase("files", "done", m.files ? `${m.files.toLocaleString("en-US")} files` : "", m.files ? `Mapped ${m.files.toLocaleString("en-US")} files` : "Mapped the code"),
    learned: (l) => {
      // The session read marks the step itself, with what it found, the moment it lands.
      if (l.sessions <= 0 || readsSessions) return;
      pair.phase("decisions", "done", `${l.sessions} sessions`, `Read ${l.sessions} past Claude sessions`);
    },
  };
}

/** Repo-relative with forward slashes, for printing. */
function shown(repo: string, path: string): string {
  return relative(repo, path).split("\\").join("/");
}

/** Agents init knows by another id: both read AGENTS.md. */
const AGENT_ALIASES: Record<string, string> = { codex: "agents", opencode: "agents" };

/**
 * The `init --pair` run Trail's page is following, while it runs: a crash then
 * tells the page the run stopped (see the end of this file).
 */
let livePair: PairRun | null = null;

/** `graft init`. */
async function runInitCommand(dir: string, opts: InitOptions, progress?: InitProgress): Promise<{ ids: string[]; laptop: string[] } | null> {
    // With --pair, Trail's page is waiting on this run: one that stops before
    // telling Trail about itself says why there, so the page doesn't wait on.
    const stopPaired = async (reason: SetupFailure) => {
      if (opts.pair === undefined || !validPairCode(opts.pair) || !useServerOption(opts.server)) return;
      await failPair(trailUrl(), opts.pair, reason);
    };
    if (opts.listAgents) {
      for (const id of [...hostIds(), "claude"]) console.log(id);
      return null;
    }
    const repo = resolve(dir);
    // Codex and OpenCode read AGENTS.md: `--agents codex` means that wiring.
    // The name as given is kept for Trail's onboarding page.
    const asked = Array.isArray(opts.agents) ? opts.agents : undefined;
    // `--agents auto`: the website's one setup prompt, run by an agent with no one to ask.
    const auto = asked?.includes("auto") === true;
    if (auto && asked!.length > 1) {
      console.error("✗ --agents auto picks the agents itself: give it on its own, or name the agents instead");
      await stopPaired("bad_agents");
      process.exit(1);
    }
    const explicit = asked && !auto ? [...new Set(asked.map((id) => AGENT_ALIASES[id] ?? id))] : undefined;

    // Checked before anything is written: run from the home folder, init wired
    // it, mapped every code file under it, then said to commit.
    const refusal = homeFolderRefusal(repo);
    if (refusal) {
      console.error(refusal);
      await stopPaired("home_folder");
      process.exitCode = 1;
      return null;
    }
    // Trail's page shares a repo with the team: a folder that isn't one (or holds
    // several) would be set up with nothing to share.
    if (opts.pair !== undefined && !isGitWorkTree(repo)) {
      console.error(NOT_GIT_PAIR_REFUSAL);
      await stopPaired("not_git");
      process.exitCode = 1;
      return null;
    }

    if (explicit) {
      const validIds = [...hostIds(), "claude"];
      const unknown = explicit.filter((id) => !validIds.includes(id));
      if (unknown.length) {
        console.error(`✗ unknown agent id(s): ${unknown.join(", ")}; valid: ${validIds.join(", ")}`);
        await stopPaired("bad_agents");
        process.exit(1);
      }
    }

    // A VS Code workspace file here means its folders are what agents open as
    // roots, so they — not this directory — get the wiring and the graphs.
    const codeWsChoice = await chooseCodeWorkspace(repo, opts);
    if (codeWsChoice === undefined) {
      console.error("· cancelled — nothing written");
      return null;
    }
    const codeWs = codeWsChoice.ws;

    // Which agents to wire, decided before anything is written. Explicit flags
    // win; otherwise prompt on a TTY, and on a pipe write nothing rather than
    // guessing (pre-0.8 this silently wired every agent the machine had ever
    // installed — see --yes to get that back).
    const home = homedir();
    const plan = planInit(repo, { home });
    const detectedIds = plan.filter((p) => p.detected).map((p) => p.id);
    const noAgents = (opts as { agents?: unknown }).agents === false;

    // auto: the main agents' repo files plus the laptop's; out-of-repo writes only for `laptop`, the agents installed here and the caller.
    const autoSel = auto ? autoSelection({ home, repo }) : null;
    const laptop = autoSel?.laptop;
    let ids: string[];
    // The consent answer from the picker. Undefined everywhere else — a scripted
    // or flag-driven init never asked, so it must not silently answer.
    let consent: boolean | undefined;
    if (autoSel) ids = autoSel.repo;
    else if (explicit) ids = explicit;
    else if (opts.allAgents) ids = plan.map((p) => p.id);
    else if (noAgents) ids = ["claude"];
    else if (opts.yes || opts.dryRun) ids = detectedIds;
    else if (process.stdin.isTTY && process.stderr.isTTY) {
      // The consent row is only offered when telemetry could run, which it never
      // can now (permanently off), so the picker shows agents only.
      const reason = offReason();
      const picked = await runPicker(plan, repo, home, {
        offerTelemetry: reason === null || userCanEnable(reason),
        telemetryChecked: reason === null,
      });
      if (picked === null) {
        console.error("· cancelled, nothing written");
        return null;
      }
      ids = picked.hosts;
      consent = picked.telemetry;
    } else {
      console.error(formatNonInteractiveHelp(detectedIds));
      return null;
    }

    // The picker's answer, recorded before anything is wired: a user who
    // unchecked the row must not have this run's init_completed sent.
    if (consent !== undefined) {
      patchState({ enabled: consent, noticeShownAt: new Date().toISOString() });
    }

    // Workspace parent: every child repo gets its OWN wiring too. A session
    // opens at a repo root, not at the parent, and reads `.claude/` from there —
    // wiring only the parent leaves each child with no skill, hooks, or MCP.
    // The parent's own wiring stays (queries there federate across children).
    // With a VS Code workspace, each of its folders is such a root in turn.
    const globalDir = program.opts<GlobalOpts>().dir;
    const roots = codeWs ? codeWs.folders : [repo];
    const overrideFor = (root: string) => (root === repo ? globalDir : undefined);
    const childrenOf = new Map<string, string[]>(
      roots.map((root) => [root, isWorkspaceBuildRoot(root, overrideFor(root)) ? discoverWorkspaceChildren(root) : []]),
    );
    const children = childrenOf.get(repo) ?? [];
    // Each root FIRST: its build is the workspace build, which builds every child's
    // graph, so each child's own `buildGraphIfMissing` then finds one and no-ops.
    const targets = [
      ...new Map(
        roots
          .flatMap((root) => [root, ...childrenOf.get(root)!.map((c) => join(root, c))])
          .map((t) => [process.platform === "win32" ? t.toLowerCase() : t, t] as const),
      ).values(),
    ];
    const label = (target: string) => relative(repo, target).split("\\").join("/") || ".";

    if (opts.dryRun) {
      if (autoSel)
        console.error(`· --agents auto: repo files for Claude Code, Cursor, Codex and OpenCode; laptop settings for ${autoSel.agents.length ? agentList(autoSel.agents) : "none (no agent found here)"}\n`);
      if (codeWs) {
        console.error(`· VS Code workspace ${basename(codeWs.file)}: ${roots.length} folder(s) — ${roots.map(label).join(", ")}`);
        for (const target of targets) {
          console.error(`\n— ${label(target)}/\n` + formatPlan(laptopOnly(planInit(target, { home }), laptop), ids, target, home));
          const cfg = missingBuildConfigPath(target);
          if (cfg) console.error(`\n  would write ${cfg} (repo build settings)`);
        }
        return null;
      }
      console.error(formatPlan(laptopOnly(plan, laptop), ids, repo, home));
      // wireTarget scaffolds this before touching any agent, so a dry run that
      // listed only agent files would under-report what init writes.
      for (const target of targets) {
        const cfg = missingBuildConfigPath(target);
        if (cfg) console.error(`\n  would write ${cfg} (repo build settings)`);
      }
      for (const child of children)
        console.error(`\n· ${child}/ (workspace child)\n` + formatPlan(laptopOnly(planInit(join(repo, child), { home }), laptop), ids, join(repo, child), home));
      return null;
    }
    if (ids.length === 0) {
      console.error("· no agents selected, nothing written");
      return null;
    }
    // `graft build` here reuses this choice instead of asking again.
    if (codeWsChoice.remember !== undefined) patchBuildConfig(repo, { codeWorkspace: codeWsChoice.remember });

    // With --pair, Trail's onboarding page is waiting on this run: tell it
    // first, so the person can sign up while the rest of init runs.
    let pair: PairRun | null = null;
    if (opts.pair !== undefined) {
      if (!useServerOption(opts.server)) return null;
      if (!validPairCode(opts.pair)) {
        console.error(`✗ --pair takes the code from Trail's onboarding page, got "${opts.pair}"`);
        process.exitCode = 1;
        return null;
      }
      const started = await PairRun.start(repo, opts.pair, { agent: autoSel ? autoSel.agent : asked?.[0] ?? ids[0]!, version: currentVersion });
      if ("error" in started && started.status === undefined) {
        // No answer at all: most often an agent that runs commands with the
        // network off (Codex does unless asked). Setting up here would leave
        // Trail's page waiting on a run it never hears of, so stop and say how.
        const what = started.error.startsWith("Trail ") ? `Trail at ${trailUrl()}${started.error.slice("Trail".length)}` : `couldn't reach Trail at ${trailUrl()}`;
        console.error(
          `✗ ${what}, so Trail's page can't follow this setup.\n` +
            "  If you run commands without network access (a sandbox), run this same command again with network access.\n" +
            "  Otherwise check the VPN or proxy, then run it again.",
        );
        process.exitCode = 1;
        return null;
      }
      if ("error" in started) {
        console.error(`⚠ couldn't tell Trail about this run (${started.error}); setting up here anyway`);
      } else {
        pair = started;
        livePair = started;
        // An agent whose tool call runs out of time ends init with SIGTERM: say the run stopped, briefly, then go.
        process.once("SIGTERM", () => {
          const said = livePair ? livePair.fail("crashed") : Promise.resolve();
          void Promise.race([said, new Promise((ok) => setTimeout(ok, 3_000))]).finally(() => process.exit(143));
        });
        console.error(`· Trail's page is following along · ${started.url}`);
      }
      // Started as graft or by an old shim (asksForTrail): the repo is set up for trail, whose commands its agents get told to run.
      if (!trailOnPath()) console.error(`⚠ the trail command isn't installed here · ${npmInstallLine(PACKAGE_FOR.trail)} so your agents can run it`);
    }

    const wantClaude = ids.includes("claude");
    const cliPath = fileURLToPath(import.meta.url);

    // D120 (2): what each checkout holds before init writes, so its install record names only init's own changes.
    const installSnaps = TRAIL ? snapInit(targets, home) : [];
    // Under trail, each repo gets its `.trail/learnings/`, committed with the
    // code, and its folder in ~/.trail for personal learnings and corrections.
    // Before the look-back below sends its first event: that makes the repo one
    // on trail, so the event's repo id lands in `.trail/cache/` and not in a
    // `graft/` that nothing ignores.
    const notesHome = new Map<string, { created: boolean; dir: string }>();
    if (TRAIL)
      for (const target of targets) {
        const { place } = ensureRepoHome(target);
        const created = place.git ? ensureRepoTrail(place.checkout) : false;
        notesHome.set(target, { created, dir: place.git ? place.checkout : place.dir });
        if (place.git) maybeRefreshBranches(place.checkout);
      }

    // Under trail, with Claude Code picked: look back at this repo's past
    // sessions and PR reviews while the rest of init runs, and offer what came
    // up at the end. Nothing is kept without a tick (see src/init/review.ts).
    const tty = Boolean(process.stdin.isTTY && process.stderr.isTTY);
    // Past Claude sessions are on this laptop only where Claude Code is.
    const lookBack = TRAIL && wantClaude && (!laptop || laptop.includes("claude")) ? beginLookBack(repo, { plain: opts.plain === true, again: opts.lookBack === true, pair: pair !== null }) : null;
    for (const line of lookBack?.lines ?? []) console.error(line);
    if (pair) {
      const sessions = lookBack?.reads.sessions;
      if (sessions) {
        pair.phase("decisions", "running", "", "Reading what was decided in past Claude sessions");
        const run = pair;
        void sessions.result.then(
          (r) =>
            r.reason === "no_claude" || r.reason === "failed"
              ? run.phase("decisions", "done", "skipped", "Claude Code couldn't read past sessions this time")
              : r.reason === "no_sessions"
                ? run.phase("decisions", "done", "none here", "No past Claude sessions here")
                : run.phase("decisions", "done", `${r.findings.length} learning${r.findings.length === 1 ? "" : "s"}`, `Read ${r.read} past Claude session${r.read === 1 ? "" : "s"}: ${r.findings.length} learning${r.findings.length === 1 ? "" : "s"}`),
          () => run.phase("decisions", "done", "skipped"),
        );
      } else if (lookBack?.reads.lb) pair.phase("decisions", "running", "", "Reading past Claude sessions");
      else pair.phase("decisions", "done", "skipped");
      if (lookBack?.reads.reviews) pair.phase("prs", "running", "", "Reading pull requests");
      else pair.phase("prs", "done", "skipped");
      // Each learning on the page the moment a read checks it, not when init is done.
      const run = pair;
      const author = noteAuthor(repo);
      lookBack?.reads.live.listen((l) => run.learning(l, author));
    }

    if (codeWs)
      console.error(`· VS Code workspace ${basename(codeWs.file)}: wiring ${roots.length} folder(s): ${roots.map(label).join(", ")}`);
    for (const root of roots) {
      const kids = childrenOf.get(root)!;
      if (kids.length) console.error(`· workspace: wiring ${root} and ${kids.length} child repo(s): ${kids.join(", ")}`);
    }

    // Today's output, file by file, behind --verbose. Everything else gets one
    // line per step: the graph, then one per agent.
    const verbose = opts.verbose === true;
    const reports: WireReport[] = [];
    for (const target of targets) {
      if (verbose && (target !== repo || codeWs)) console.error(`\n· ${label(target)}/`);
      reports.push(wireTarget(target, ids, { home, cliPath, plan, opts, wantClaude, quiet: !verbose, laptop }));
    }
    // The agents now working on this laptop, for Trail's page, as soon as they are.
    if (pair && autoSel) pair.findings({ agents: autoSel.agents });
    if (verbose && autoSel) console.error(`✓ ${autoSummary(autoSel.agents)}`);

    // The graph, built once per root after the wiring: a workspace parent's
    // build is the workspace build, so it covers every child.
    const graphLines: string[] = [];
    if (!verbose) {
      pair?.phase("files", "running", "", "Mapping the code");
      for (const root of roots) {
        const kids = childrenOf.get(root)!;
        const where = codeWs ? ` · ${label(root)}` : "";
        const res = await buildGraphWithProgress(root, { build: opts.build, cliPath });
        for (const m of res.messages) console.error(m);
        const existing = res.built ? null : loadGraphCached(contextDirFor(root, kids.length ? undefined : overrideFor(root)));
        const fmt = (x: number) => x.toLocaleString("en-US");
        let graphLine: string;
        if (res.graph) {
          graphLine = `✓ graph built · ${fmt(res.graph.nodes)} nodes, ${fmt(res.graph.edges)} edges${res.graph.files ? ` from ${fmt(res.graph.files)} file${res.graph.files === 1 ? "" : "s"}` : ""}${where}`;
        } else if (res.built) {
          graphLine = `✓ graph built${where}`;
        } else if (res.failed) {
          graphLine = res.tooLarge
            ? `⚠ no graph built${where}: the repository is too big for one map; build one of the parts listed above with ${cmd("graft build --only-dir <part>")}, or each into its own map with ${cmd("graft build --all-parts")}`
            : res.timedOut
            ? `⚠ the graph build ${res.reason}${where}: run ${cmd("graft build")} to finish it`
            : `⚠ the graph build failed${where}${res.reason ? ` (${res.reason})` : ""}: run ${cmd("graft build")} to see why`;
          // init still exits 0 for this, so the closing issue-tracker line has to be asked for.
          if (!res.tooLarge && !res.timedOut) noteFailureForReport();
        } else if (existing) {
          graphLine = `✓ graph ready · ${fmt(existing.meta.nodeCount)} nodes, ${fmt(existing.meta.edgeCount)} edges${where}`;
        } else if (hasGraftIndex(root)) {
          graphLine = `✓ graph ready${where}`;
        } else {
          graphLine = `· skipped the graph build${where}: run ${cmd("graft build")}`;
        }
        graphLines.push(graphLine);
      }
    }
    // After the graph build too: it adds the map's ignore lines (`.trail/.gitignore` under trail, `.gitignore` and `.ignore`
    // under graft), and those are init's writes.
    recordInit(installSnaps);

    // --pair hears the same stages --connect does; only the ones InitProgress
    // has no slot for (a read starting, the PR read, nothing to read) stay inline.
    const report: InitProgress | undefined = pair ? pairProgress(pair, Boolean(lookBack?.reads.sessions)) : progress;
    if (report?.mapped) {
      const g = loadGraphCached(contextDirFor(repo, children.length ? undefined : program.opts<GlobalOpts>().dir));
      report.mapped({
        nodes: g?.meta.nodeCount ?? 0,
        edges: g?.meta.edgeCount ?? 0,
        files: g ? g.nodes.filter((n) => n.kind === "file").length : 0,
      });
    }

    // With --pair, one lookup measured against reading the files whole: the
    // page's token step. It needs the map, so it follows the build.
    let tokens: ReturnType<typeof tokensOnOneLookup> = null;
    if (pair) {
      pair.phase("tokens", "running", "", "Measuring one lookup against reading the files");
      tokens = tokensOnOneLookup(repo, { contextDir: program.opts<GlobalOpts>().dir });
      pair.tokensDone(tokens);
    }

    if (!verbose) {
      // Warnings and removals in full, whatever else is folded.
      const removed = [...new Set(reports.flatMap((r) => r.retracted))];
      for (const id of removed) console.error(`- removed ${id} (agent not selected)`);
      for (const w of reports.flatMap((r) => r.warnings)) console.error(w);
      const writesFor = (id: string) =>
        (plan.find((p) => p.id === id)?.writes ?? []).filter((w) => opts.global !== false || w.scope !== "global");
      if (graphLines.length) console.error(graphLines.join("\n"));
      if (autoSel) console.error(`✓ ${autoSummary(autoSel.agents)}`);
      else {
        const width = Math.max(...ids.map((id) => id.length));
        for (const id of ids) {
          const summary = compactWrites(writesFor(id), repo, home);
          console.error(`✓ ${id.padEnd(width)}   ${summary}`.trimEnd());
        }
      }
    }

    // Under trail: what the look-back found, and #662's team rows (what
    // reviewers kept flagging on merged PRs, and Claude Code's notes about the
    // repo on this machine), what the person kept, where this repo's learnings
    // are, and how many there already are.
    let learnedNow = false;
    let teamSaved = 0;
    // What the look-back read, for the --pair and --connect pages, and the skills it found (--pair names them).
    let sessionsRead = 0;
    let skillsFound: FoundSkill[] = [];
    if (lookBack) {
      // With --pair the person reviews what was found on Trail's page, so no screen here, as with no terminal.
      const screen = tty && !pair;
      const learned = await finishLookBack(repo, lookBack.reads, { yes: opts.yes === true, verbose: opts.verbose === true, say: (l) => console.error(l), ...(screen ? { io: { stdin: process.stdin, stdout: process.stderr } } : {}) });
      // #662's lines for the team rows it kept with no screen, in its words.
      const { fromReviews, fromSessions, fromMemory } = learned.teamKept ?? { fromReviews: null, fromSessions: null, fromMemory: null };
      if (fromReviews?.saved.length) {
        const n = fromReviews.saved.length;
        const what = n < fromReviews.offered ? `kept ${n} of the ${fromReviews.offered} learnings` : `${n} learning${n === 1 ? "" : "s"}`;
        console.error(`✓ ${what} from this repo's pull requests`);
        // saveReviewFindings keeps the findings' order.
        fromReviews.saved.forEach((note, i) => {
          const prs = fromReviews.kept[i]?.prs ?? [];
          console.error(`    for your team · ${note.title}${prs.length ? ` (${prs.map((n) => `#${n}`).join(", ")})` : ""}`);
        });
      }
      if (fromSessions?.saved.length) {
        const n = fromSessions.saved.length;
        console.error(`✓ ${n < fromSessions.offered ? `kept ${n} of the ${fromSessions.offered} learnings` : `${n} learning${n === 1 ? "" : "s"}`} from your past Claude sessions here`);
        for (const note of fromSessions.saved) console.error(`    for your team · ${note.title}`);
      }
      if (fromMemory?.saved.length) {
        console.error(`✓ kept ${fromMemory.saved.length} of the ${fromMemory.offered} notes your Claude keeps about this repo`);
        for (const note of fromMemory.saved) console.error(`    ${note.scope === "personal" ? "just for you " : "for your team"} · ${note.title}`);
      }
      sessionsRead = learned.read?.sessions ?? 0;
      skillsFound = learned.skills ?? [];
      const prs = learned.read?.prs;
      if (pair && prs !== undefined && prs !== null) {
        const n = fromReviews?.saved.length ?? 0;
        pair.phase("prs", "done", `${prs} PRs`, `Read ${prs} merged PRs: ${n} learning${n === 1 ? "" : "s"}`);
      }
      // The team learnings kept with no screen, said in no past session; after a screen the page lists the repo's own.
      const notes = [...(fromReviews?.saved ?? []), ...(fromSessions?.saved ?? []), ...(fromMemory?.saved ?? [])].map((note) => ({ note, sessions: 0 }));
      report?.learned?.({ notes, sessions: sessionsRead });
      learnedNow = learned.kept > 0;
      teamSaved = learned.team;
      if (learnedNow) {
        console.error("· Claude follows them from your next session");
        if (learned.inRepo) console.error(commitLines({}, teammatesOn(repo), "repo").uncommitted);
      }
    }
    // Not looked back (not trail, or not Claude Code): the page still gets its stage.
    if (!lookBack) report?.learned?.({ notes: [], sessions: 0 });
    if (TRAIL && !learnedNow) {
      const home = notesHome.get(repo);
      if (home) {
        const learnings = liveLearnings(listNotes(repo, { branches: false })).filter((n) => n.scope === "repo");
        if (learnings.length === 0) console.error(`✓ learnings  ${LEARNINGS_DIR}/ · a session that fixes a bug, takes a correction or opens a PR leaves one there, for your whole team`);
        else console.error(`✓ learnings  ${learnings.length} in ${LEARNINGS_DIR}/, from ${new Set(learnings.map((n) => n.author || "someone")).size} ${new Set(learnings.map((n) => n.author)).size === 1 ? "person" : "people"}`);
      }
    }

    if (!verbose) {
      // What there is to commit: the top-level entries the picked agents wrote.
      const tops: string[] = [];
      for (const w of selectedWrites(plan, ids)) {
        if (w.scope !== "repo") continue;
        const rel = shown(repo, w.path);
        // trail's Claude Code setup shares one file in .claude/; the rest there is personal.
        if (TRAIL && rel.startsWith(".claude/") && rel !== ".claude/settings.json") continue;
        const parts = rel.split("/");
        const top = TRAIL && rel === ".claude/settings.json" ? rel : parts.length > 1 ? `${parts[0]}/` : parts[0]!;
        if (!tops.includes(top)) tops.push(top);
      }
      console.error(`· restart your agents so a new session picks up ${brand()}`);
      if (TRAIL && !tops.includes(".trail/")) tops.push(".trail/");
      // Only what git sees as new or changed: a teammate's init over committed files has nothing to commit.
      // Upstream graft also printed "· commit .claude/ .mcp.json to share it: graft/ stays local and
      // git-ignored" here. This fork leaves that tip out; only trail's commit hint remains.
      if (TRAIL) for (const root of codeWs ? roots : [repo]) {
        const kids = childrenOf.get(root)!;
        const where = codeWs ? ` in ${label(root)}` : "";
        // Outside git there is nothing to commit to, and `git status` failing
        // below would make every path look changed.
        if (!kids.length && !isGitWorkTree(root)) {
          console.error(codeWs ? `${NOT_GIT_LINE} (${label(root)})` : NOT_GIT_LINE);
          continue;
        }
        const changedTops = tops.filter((t) => {
          const r = spawnSync("git", ["status", "--porcelain", "--", t], { cwd: root, encoding: "utf8", windowsHide: true });
          return r.status !== 0 || r.stdout.trim().length > 0;
        });
        if (changedTops.length)
          console.error(
            `· commit ${changedTops.slice(0, 5).join(" and ")}${changedTops.length > 5 ? ` +${changedTops.length - 5} more` : ""}${where} once: after that, teammates' Claude reads your learnings even before they install trail`,
          );
      }
    }

    // One epilogue for the whole run. A workspace parent holds no nodes of its
    // own, so the totals come from the children — the graph the user actually got.
    const graphs = roots
      .flatMap((root) => {
        const kids = childrenOf.get(root)!;
        return kids.length ? kids.map((c) => ({ d: join(root, c), o: undefined })) : [{ d: root, o: overrideFor(root) }];
      })
      .map(({ d, o }) => loadGraphCached(contextDirFor(d, o)))
      .filter((g): g is NonNullable<typeof g> => g !== null);
    // Init builds the structural graph only: suggest the deep build when none has
    // run here yet, or the summaries are out of date past the repo's threshold.
    const staleness = combinedStaleness(graphs);
    const deepThreshold = readDeepStaleThreshold(repo);
    // With auto-deep on, the next query starts the deep build by itself: no step to suggest.
    const autoDeep = readAutoDeep(repo) && autoDeepDue(staleness, deepThreshold);
    if (verbose) console.error(
      "\n" +
        formatInitEpilogue({
          graphBuilt: graphs.length > 0,
          nodes: graphs.reduce((n, g) => n + g.meta.nodeCount, 0),
          edges: graphs.reduce((n, g) => n + g.meta.edgeCount, 0),
          deepDue: !autoDeep && deepRebuildDue(staleness, deepThreshold),
        }),
    );
    else {
      const deepLine = autoDeep ? null : initDeepSuggestion(staleness, deepThreshold, { agent: !process.stderr.isTTY });
      if (deepLine) console.error(deepLine);
    }
    if (autoDeep) {
      console.error(
        `· auto-deep is on: the next graft query, or the end of the AI assistant's turn, starts \`${cmd("graft build --deep")}\` in the background to write the prose summaries ` +
          `(an LLM pass that costs tokens; \`${cmd("graft auto-deep off")}\` stops it)`,
      );
    }
    // Hand what was found to the review page, and leave a child waiting for
    // the person to connect and review there.
    if (pair) {
      // Teammates' branches on this person's files, checked against the
      // learnings just saved and the repo's own: synchronous, so the finding
      // exists before the page is told the read is done.
      pair.phase("team", "running", "", "Checking your team's branches");
      const teamNotes = listNotes(repo, { branches: false }).filter((n) => n.scope === "repo" && !n.ref);
      // No remote (or no default branch) means nothing was checked: `teammates`
      // is left out, since an empty list would say "checked, none".
      const teammates = teammatesChecked(repo, { learnings: teamNotes });
      pair.teamDone(teammates);
      pair.findings({ tokens, sessions: lookBack?.reads.lb ? sessionsRead : undefined, teammates, ...(autoSel ? { agents: autoSel.agents } : {}) });
      await pair.finish(repo, skillsFound);
      livePair = null;
      pair.handOff(repo);
      console.error(`✓ Trail has what it found · review it in the browser: ${pair.url}`);
      if (!process.stdout.isTTY) console.error(`[trail] Tell the user, in one line: their Trail page has moved on; review what Trail found there. If it isn't open, the link is ${pair.url}`);
    }

    // Run by an agent, not a person: the last line tells it to ask about the
    // commit, since the person never saw the picker and Claude Code folds the rest.
    // With --pair the person reviews them on the Trail page first, so no ask here.
    if (teamSaved && !pair && !process.stderr.isTTY)
      console.error(
        `→ ${teamSaved} team learning${teamSaved === 1 ? "" : "s"} in ${LEARNINGS_DIR}/ ${teamSaved === 1 ? "isn't" : "aren't"} committed yet. Ask the user: "Commit ${teamSaved === 1 ? "it" : `the ${teamSaved}`} so your teammates' Claude starts from ${teamSaved === 1 ? "it" : "them"}? (yes / no)"`,
      );
    // Sorted so `claude,cursor` and `cursor,claude` aggregate as one value.
    track(
      "init_completed",
      { agents: [...ids].sort().join(","), consent: consent === undefined ? "unasked" : String(consent) },
      { repo },
    );
    return { ids, laptop: laptop ?? ids };
}

/** A plan with the out-of-repo writes only for `laptop`'s hosts; the plan itself when every host may write there. */
function laptopOnly(plan: ReturnType<typeof planInit>, laptop: string[] | undefined): ReturnType<typeof planInit> {
  if (!laptop) return plan;
  return plan.map((p) => (laptop.includes(p.id) ? p : { ...p, writes: p.writes.filter((w) => w.scope === "repo") }));
}

/**
 * `trail init --connect <CODE>`: the onboarding on team.trailhq.com. Claims the
 * one-time code (a wrong or spent one stops here, before anything is written),
 * saves the workspace token where `trail login` keeps it, then runs init as
 * usual while the page ticks off connected, mapped and learned. At the end,
 * one summary of the repo goes up (a lookup's tokens saved, the learnings'
 * titles, teammates' branches from git: never code, diffs or session text),
 * then `done`. Offline, init still sets the repo up and says how to connect.
 */
async function runConnectInit(dir: string, opts: InitOptions): Promise<void> {
  if (opts.listAgents || opts.dryRun) {
    if (opts.dryRun) console.error("· --dry-run: not connecting");
    await runInitCommand(dir, opts);
    return;
  }
  const repo = resolve(dir);
  if (!useServerOption(opts.server)) return;
  const base = trailUrl();
  const code = normalizeCode(opts.connect ?? "");
  if (!code) {
    console.error(`✗ "${opts.connect ?? ""}" isn't a Trail code · it looks like TRL-7F2A-K9QD, from ${base}/welcome/code`);
    process.exitCode = 1;
    return;
  }
  const ref = repoRef(repo);
  const machine = machineName();
  const got = await claimConnectCode(base, code, { machine, repo: ref });
  const cloud = "cloud" in got ? got.cloud : null;
  if ("cloud" in got) {
    const cloud = got.cloud;
    writeCloud(cloud);
    // A sign-in link out from before is moot now.
    clearPending();
    console.error(`✓ connected to workspace ${cloud.workspace.name}`);
    track("brain_signup_settled", { outcome: "linked", mode: "connect", duration_bucket: durationBucket(0) }, { repo });
  } else if (got.reason === "invalid") {
    console.error(`✗ ${got.error} · get a new code at ${base}/welcome/code`);
    process.exitCode = 1;
    return;
  } else {
    console.error(offlineLine(got.error, base, code, cmd("graft init")));
  }
  const reporter = cloud ? new OnboardingReporter(cloud, ref, { machine }) : null;
  void reporter?.stage("connected");

  // What init learned this run, kept for the summary.
  const heard: { notes: Array<{ note: Note; sessions?: number }>; sessions: number } = { notes: [], sessions: 0 };
  const progress: InitProgress | undefined = reporter
    ? {
        mapped: (m) => void reporter.stage("mapped", m),
        learned: (l) => {
          Object.assign(heard, l);
          const team = learningsSummary(repo, l.notes);
          void reporter.stage("learned", { learnings: team.length, sessions: l.sessions || Math.max(0, ...team.map((t) => t.sessions)) });
        },
      }
    : undefined;
  // The page's command is pasted into a terminal, but an agent may run it for
  // them: with no terminal to pick in, wire the agents this machine has.
  const interactive = process.stdin.isTTY && process.stderr.isTTY;
  const res = await runInitCommand(dir, interactive ? opts : { ...opts, yes: true }, progress);
  if (!reporter || !cloud) return;
  if (!res) {
    await reporter.flush();
    return;
  }

  // What Trail found, for the page: route B, summaries only.
  const learnings = learningsSummary(repo, heard.notes);
  const sessions = heard.sessions || Math.max(0, ...learnings.map((l) => l.sessions));
  const tokens = tokensOnOneLookup(repo, { contextDir: program.opts<GlobalOpts>().dir });
  const teamNotes = listNotes(repo, { branches: false }).filter((n) => n.scope === "repo" && !n.ref);
  const teammates = teammatesFromGit(repo, { learnings: teamNotes });
  const sent = await reporter.summary({ tokens, ...(sessions ? { sessions } : {}), learnings, teammates });
  await reporter.stage("done");
  await reporter.flush();
  // Claude Code gets the workspace's tools and skills through one user-level `trail` entry.
  const brainsEntry = res.laptop.includes("claude") && opts.global !== false ? installBrainsServer(homedir()) : null;
  if (sent) {
    const parts = [
      tokens ? `one lookup saved ${tokens.pct}% of the tokens` : null,
      `${learnings.length} learning${learnings.length === 1 ? "" : "s"}`,
      `${teammates.length} teammate branch${teammates.length === 1 ? "" : "es"} on your files`,
    ].filter(Boolean);
    console.error(`✓ sent ${cloud.workspace.name} a summary: ${parts.join(", ")} · titles, counts and names only, no code`);
    console.error(`· see what Trail found: ${base}/welcome/code/found`);
  } else {
    console.error(`· couldn't send the summary to Trail this time · with a new code from ${base}/welcome/code, ${connectAgain(cmd("graft init"), "<code>", base)} sends it again`);
  }
  if (brainsEntry?.action === "created" || brainsEntry?.action === "updated")
    console.error(`✓ Claude Code gets your team's learnings and skills in every project · restart it to pick them up`);
}

/** What one target's wiring did, for the compact summary to report. */
interface WireReport {
  /** Hosts whose files were removed because they were not selected. */
  retracted: string[];
  /** ⚠ lines, printed in full. */
  warnings: string[];
}

/** One repo's worth of `init` writes — the parent, then each workspace child. */
function wireTarget(
  repo: string,
  ids: string[],
  ctx: {
    home: string;
    cliPath: string;
    plan: ReturnType<typeof planInit>;
    wantClaude: boolean;
    opts: { build?: boolean; mcp?: boolean; hooks?: boolean; global?: boolean; statusline?: boolean };
    /** Collect warnings and removals instead of printing a line per file, and
     *  leave the graph build to the caller (see buildGraphWithProgress). */
    quiet?: boolean;
    /** When given, only these hosts write outside the repo (`--agents auto`). */
    laptop?: string[];
  },
): WireReport {
    const { home, cliPath, plan, wantClaude } = ctx;
    const quiet = ctx.quiet === true;
    const opts = quiet ? { ...ctx.opts, build: false } : ctx.opts;
    const report: WireReport = { retracted: [], warnings: [] };
    // Every per-file line goes through here; in quiet mode only ⚠ lines survive.
    const say = (line: string) => {
      if (!quiet) console.error(line);
      else if (line.startsWith("⚠")) report.warnings.push(line);
    };
    const wantStatusline = statuslineWanted({ statusline: opts.statusline });

    // Before any agent wiring, and regardless of which agents were picked: the
    // repo's own build settings. Only absent keys are added, so re-running init
    // never discards an edited exclude list, and a config written by an older
    // graft still learns the options it predates.
    // An unreadable settings file is left as it is (replacing it would lose its
    // settings): said, and the rest of init goes on.
    try {
      const configPath = ensureDefaultBuildConfig(repo);
      if (configPath) say(`✓ wrote ${configPath}`);
    } catch (e) {
      if (!(e instanceof UnreadableSettingsError)) throw e;
      say(`⚠ ${e.path} cannot be read (${e.reason}): left unchanged — fix or delete it, then run \`graft init\` again.`);
    }

    // Converge, don't just add. init writes the selected hosts; without this it
    // never touches the rest, so a repo wired by an older version (or by the same
    // version with different --agents) keeps that run's files forever — and
    // `reconcileWiring` then keeps them *up to date*, which is worse than stale.
    // Retract every host NOT being written now; `exclude` spares the ones about to
    // be rewritten, and the graph cache is kept (init is one step from using it).
    const retracted = changed(
      runRetract(repo, { home, apply: true, global: opts.global, cache: false, exclude: ids }),
    ).filter((r) => r.action !== "skipped-unparseable");
    for (const r of retracted) say(`- removed ${r.path} (${r.what}): agent not selected`);
    report.retracted = [...new Set(retracted.map((r) => r.hostId))];

    if (wantClaude) {
      // `global`/`home` are threaded through alongside `statusline`: the claude layer
      // writes under `~/.claude` now (hosts/claude-global.ts), so --no-global has to
      // reach it or the flag would silently mean "no out-of-repo writes, except three".
      const claudeGlobal = opts.global !== false && (!ctx.laptop || ctx.laptop.includes("claude"));
      const res = runInit(repo, { build: opts.build, cliPath, statusline: wantStatusline, global: claudeGlobal, home, brand: brand() });
      say(`✓ wrote ${res.settingsPath}`);
      for (const s of res.shims) say(`✓ wrote ${s}`);
      if (res.skill) say(`✓ wrote ${res.skill}`);
      if (!res.mcp) {
        // trail registers no server for Claude Code: the hooks and the `trail` command cover it.
      } else if (res.mcp.action === "skipped-unparseable")
        say(`⚠ .mcp.json: ${res.mcp.path} left unchanged (not valid JSON); add the graft server manually`);
      else if (res.mcp.action === "unchanged")
        say(`· mcp claude: ${res.mcp.path} (already registered)`);
      else
        say(`✓ mcp claude: ${res.mcp.path} (${res.mcp.action}); restart Claude Code to load the graft MCP server`);
      say(res.built ? `✓ built the graph (${cmd("graft build")})` : "· skipped graph build");
      if (!wantStatusline) say("· skipped Claude Code statusLine (--no-statusline)");
      for (const w of res.warnings) say(`⚠ ${w}`);
    }

    // `ids` is already resolved, so hosts init is always driven by an explicit
    // list — never by its own detection fallback.
    const others = ids.filter((id) => id !== "claude");
    if (others.length > 0) {
      const r = runHostsInit(repo, {
        agents: others,
        home,
        mcp: opts.mcp,
        hooks: opts.hooks,
        global: opts.global,
        laptop: ctx.laptop,
        brand: brand(),
      });
      // A config graft could not parse is left untouched rather than clobbered —
      // say so instead of reporting it as written. Kilo's kilo.jsonc is the common
      // case: JSONC comments are not JSON, and rewriting would delete them.
      const sayWrite = (label: string, w: { id: string; path: string; action: string }) =>
        say(
          w.action === "skipped-unparseable"
            ? `⚠ ${label}${w.id}: ${w.path} left unchanged (not valid JSON — // comments count) — add graft's entries by hand` +
                // The one config graft can't auto-merge often enough to be worth
                // naming the exact keys for: a JSONC kilo.jsonc the user has commented.
                (w.id === "kilo-config" ? `\n  → add "${kiloRuleRel(hostWiringName(repo, brand()))}" to "instructions", and a "${hostWiringName(repo, brand())}" server under "mcp"` : "")
            : `✓ ${label}${w.id}: ${w.path} (${w.action})`,
        );
      for (const w of r.written) sayWrite("", w);
      for (const m of r.mcp) sayWrite("mcp ", m);
      for (const h of r.hooks) say(`✓ hook ${h.id}: ${h.path} (${h.action})`);
      // Phase 2 (4.17, Q3): Codex runs Trail's hooks only once the person trusts them in /hooks.
      const codexWrite = r.hooks.find((h) => h.id === "codex-hooks");
      if (codexWrite) {
        // An entry rewritten in place keeps its trust key but not its bytes, and Codex trusts the bytes (its hash,
        // which codexTrust can't recompute): after an update, ask the person to look in /hooks whatever the records say.
        const trust = codexWrite.action === "updated"
          ? CODEX_COPY.trust
          : codexTrustLine({ ...process.env, HOME: home, CODEX_HOME: process.env.CODEX_HOME || join(home, ".codex") });
        // A ⚠ line, so the short output keeps it too: until then Trail does nothing in Codex.
        if (trust) say(`⚠ ${trust}`);
      }
      // Only worth saying when there was actually something out-of-repo to skip.
      if (opts.global === false && selectedWrites(plan, ids).some((w) => w.scope === "global"))
        say("· skipped out-of-repo writes (--no-global)");
    }

    // Record WHICH graft wrote this repo's agent files, and under which flags.
    // Every entry point compares this against the running binary and re-writes
    // them on a mismatch, so an `npm i -g` upgrade reaches the hooks/skill/rules
    // too — not just the binary. The flags ride along so a refresh replays the
    // user's choices (notably --no-global) instead of overriding them.
    writeStamp(repo, currentVersion, ids, {
      global: opts.global !== false,
      mcp: opts.mcp !== false,
      hooks: opts.hooks !== false,
      statusline: wantStatusline,
      ...(ctx.laptop ? { laptop: ctx.laptop } : {}),
    });

    // Every host's wiring points at graft/, so the graph is built whatever was
    // selected — not only when Claude Code is in the list (runInit does its own).
    if (!wantClaude) {
      if (!quiet)
        say(
          buildGraphIfMissing(repo, { build: opts.build, cliPath })
            ? `✓ built the graph (${cmd("graft build")})`
            : "· skipped graph build",
        );
    }
    return report;
}

/** Group a retraction report by host, so the output reads as "what leaves each agent". */
function formatRetractions(rs: Retraction[], apply: boolean): string {
  const hit = changed(rs);
  if (hit.length === 0) return "· nothing to remove: no graft wiring found here";
  const verb = apply ? "removed" : "would remove";
  const lines: string[] = [];
  const byHost = new Map<string, Retraction[]>();
  for (const r of hit) {
    const k = byHost.get(r.hostId) ?? [];
    k.push(r);
    byHost.set(r.hostId, k);
  }
  for (const [host, items] of byHost) {
    lines.push(`\n${host}:`);
    for (const r of items) {
      const mark =
        r.action === "skipped-unparseable"
          ? "⚠"
          : r.action === "deleted"
            ? "-"
            : "~";
      const note =
        r.action === "skipped-unparseable"
          ? ": not valid JSON, left untouched (remove the graft entry by hand)"
          : r.action === "deleted"
            ? ` (${r.what}, deleted)`
            : ` (${r.what})`;
      const scope = r.scope === "global" ? " [machine-wide]" : "";
      lines.push(`  ${mark} ${verb}: ${r.path}${scope}${note}`);
    }
  }
  return lines.join("\n").replace(/^\n/, "");
}

grouped(program.command("uninstall"), GROUP.setup)
  .description(`Remove every file and config entry ${TRAIL ? "trail or graft" : "graft"} has written to this repo (the inverse of init)`)
  .argument("[dir]", "target repo directory", ".")
  .option("-y, --yes", "actually remove (without this, prints what it would remove and exits)")
  .option("--keep-cache", "keep graft/ and the .gitignore entries: wiring only")
  .option("--no-global", "leave out-of-repo files alone (~/.codex, ~/.gemini)")
  .action((dir: string, opts: { yes?: boolean; keepCache?: boolean; global?: boolean }) => {
    const repo = resolve(dir);
    const home = homedir();
    const common = { home, global: opts.global, cache: opts.keepCache ? false : true };

    if (!opts.yes) {
      console.error(formatRetractions(planRetract(repo, common), false));
      console.error("\nDry run: nothing was touched. Re-run with -y to remove.");
      if (opts.global !== false)
        console.error("Entries marked [machine-wide] affect every project; --no-global skips them.");
      return;
    }
    const done = runRetract(repo, { ...common, apply: true });
    console.error(formatRetractions(done, true));
    const bad = changed(done).filter((r) => r.action === "skipped-unparseable");
    console.error(
      bad.length
        ? `\n⚠ ${bad.length} file(s) could not be parsed and were left as-is: see above.`
        : `\n✓ ${brand()} fully removed. \`${cmd("graft init")}\` re-wires from scratch.`,
    );
  });


/* -------------------------------------------------------------------------- */
/* trail login · logout · workspace                                           */
/* -------------------------------------------------------------------------- */

/**
 * `trail login`: sign this laptop in to a Trail workspace through the
 * browser. No code to copy: the link carries a fresh state, the person signs
 * in and allows it there, and this laptop claims its own token. In a
 * terminal it opens the browser and waits. Run by an agent, it prints the
 * link for the agent's reply and leaves a background wait to finish it, so
 * the agent never sits blocked. `--workspace` (or the repo's
 * `.trail/workspace.json`) picks the workspace on that page. A laptop
 * already signed in links another repo the same way, to the same
 * workspace or another one: each repo goes to one workspace.
 *
 * `--code` skips the browser: Trail's web app made the one-time code for the
 * person already signed in there, so the laptop trades it for its token
 * straight away.
 */
function loginCommand(name = "login"): Command {
  return new Command(name)
    .description("Sign this laptop in to a Trail workspace (disabled in this fork: Trail cloud is off)")
    .argument("[dir]", "the repo to add", ".")
    // Trail cloud is off in this fork: the options are still parsed (the action refuses), but `--help`
    // no longer advertises a sign-in code, a workspace or a server (upstream defaulted to team.trailhq.com).
    .addOption(new Option("--code <code>", "Trail cloud: disabled in this fork").hideHelp())
    .addOption(new Option("--workspace <slug>", "Trail cloud: disabled in this fork").hideHelp())
    .addOption(new Option("--server <url>", "Trail cloud: disabled in this fork").hideHelp())
    .action(async (dir: string, opts: { server?: string; workspace?: string; code?: string }) => {
      // Trail cloud is permanently off: refuse, like `telemetry enable`, before
      // anything is remembered, opened or sent.
      if (!cloudEnabled()) {
        console.error(`✗ ${CLOUD_DISABLED}`);
        process.exitCode = 1;
        return;
      }
      const repo = resolve(dir);
      // Saved on the link, so its sign-in and every upload after go there; nothing in the environment.
      const server = opts.server === undefined ? undefined : serverUrl(opts.server);
      if (server === null) {
        console.error(`✗ --server takes a URL, like https://trail.acme.internal`);
        process.exitCode = 1;
        return;
      }
      if (opts.code !== undefined) {
        await loginWithCode(repo, opts.code, server ?? trailUrl());
        return;
      }
      const slug = opts.workspace?.trim().toLowerCase() || (server ? undefined : teamWorkspace(repo)?.workspace);
      // The workspace this repo goes to: a laptop signed in elsewhere still links this one.
      const here = workspaceRepo(repo);
      const cloud = here.git ? cloudForRepo(here.key) : readCloud();
      if (cloud) {
        if (slug && slug !== cloud.workspace.slug) {
          console.error(`✗ this repo goes to workspace ${cloud.workspace.name} · run ${cmd("graft logout")} --workspace ${cloud.workspace.slug}, then ${cmd("graft login")} --workspace ${slug}`);
          process.exitCode = 1;
          return;
        }
        addAgentEntries();
        console.error(`✓ already signed in to workspace ${cloud.workspace.name} · ${cloud.workspace.url}`);
        return;
      }
      rememberRepo(repo);
      const url = loginLink(repo, process.env, Date.now(), server, slug);
      if (!process.stdout.isTTY) {
        printLines(loginLines(url, slug));
        startWaiting();
        return;
      }
      console.error(`· sign in to Trail in your browser:\n  ${url}`);
      openBrowser(url);
      console.error("· waiting for you to sign in · ctrl-c stops");
      const got = await waitForConnect({ waitMs: 10 * 60 * 1000 });
      if (got && "cloud" in got) {
        addAgentEntries();
        printLines(cloudLines(repo, { command: "note", agent: false }));
      } else if (got && "error" in got) {
        console.error(`✗ ${got.error} · run ${cmd("graft login")} again for a new link`);
        process.exitCode = 1;
      } else console.error(`· not signed in yet · the link stays good for a day`);
    });
}

/** `trail login --code`: trade the web app's one-time code for this laptop's token, then set up its agents. */
async function loginWithCode(repo: string, code: string, base: string): Promise<void> {
  const before = readCloud();
  const got = await claimLoginCode(base, code.trim());
  if ("error" in got) {
    console.error(`✗ ${got.error}`);
    process.exitCode = 1;
    return;
  }
  const cloud: Cloud = { ...got.cloud, url: base, linkedAt: Date.now() };
  if (before && (before.workspace.slug !== cloud.workspace.slug || before.url !== base)) {
    console.error(`· this laptop is also signed in to workspace ${before.workspace.name}; each repo goes to one of them (${cmd("graft workspace")})`);
  }
  // Nothing recorded before signing in goes up.
  if (!before) dropActivity();
  writeCloud(cloud);
  // A sign-in link out from before is moot now.
  clearPending();
  rememberRepo(repo);
  addAgentEntries();
  const sent = await syncWorkspaceRepos(cloud).catch(() => ({ repos: 0, learnings: 0 }));
  console.log(`✓ this laptop is signed in to Trail workspace ${cloud.workspace.name} · ${cloud.workspace.url}`);
  if (sent.repos) console.log(`✓ shared ${sent.learnings} learning${sent.learnings === 1 ? "" : "s"} from ${sent.repos} repo${sent.repos === 1 ? "" : "s"}`);
  if (!process.stdout.isTTY) {
    console.log(
      `[${brand()}] Tell the user, in one line, that this laptop is signed in to their Trail workspace ${cloud.workspace.name}: Claude Code, Codex and Cursor here have its brand, skills and learnings from their next session. Don't repeat the code.`,
    );
  }
}

/**
 * Once this laptop is signed in, every coding agent installed on it gets the
 * workspace's tools in every project, with nothing more to run: Claude Code
 * and Cursor through a user-level workspace-only `trail` server, Codex
 * through its user-level `trail` server (the one `trail init` writes, which
 * passes the workspace through once signed in). Only for agents installed
 * here. Best effort.
 */
function addAgentEntries(): void {
  const home = homedir();
  try {
    if (existsSync(join(home, ".claude.json")) || existsSync(join(home, ".claude"))) installBrainsServer(home);
    if (existsSync(join(home, ".cursor"))) installCursorBrainsServer(home);
    if (existsSync(join(home, ".codex"))) upsertCodexToml("codex", join(home, ".codex", "config.toml"), "trail");
  } catch {
    // a config that can't be written leaves that agent as it was
  }
}

function logoutCommand(name = "logout"): Command {
  return new Command(name)
    .description("Disconnect this machine from its Trail workspaces (learnings stay in your repos)")
    .option("--workspace <slug>", "disconnect only this workspace (trail workspace lists them)")
    .action((opts: { workspace?: string }) => {
      const all = readClouds();
      if (opts.workspace !== undefined) {
        const gone = all.find((c) => c.workspace.slug === opts.workspace);
        if (!gone || !clearCloud(process.env, opts.workspace)) {
          console.error(`✗ not connected to a workspace "${opts.workspace}" · ${cmd("graft workspace")} lists them`);
          process.exitCode = 1;
          return;
        }
        if (all.length === 1) {
          clearPending();
          removeBrainsServer(homedir());
          removeCursorBrainsServer(homedir());
        }
        console.error(`✓ disconnected from workspace ${gone.workspace.name} · learnings stay in your repos' .trail/`);
        return;
      }
      clearPending();
      removeBrainsServer(homedir());
      removeCursorBrainsServer(homedir());
      if (!clearCloud()) {
        console.error("· not connected to a workspace");
        return;
      }
      const names = all.map((c) => c.workspace.name).join(", ");
      console.error(`✓ disconnected from workspace${all.length > 1 ? "s" : ""} ${names} · learnings stay in your repos' .trail/`.replace("  ", " "));
    });
}

/** The repo at `repo`, as the workspace names it. */
function workspaceRepo(repo: string): { key: string; name: string; checkout: string; git: boolean } {
  const place = repoPlace(repo);
  return { key: place.key, name: repoName(place.key, place.checkout), checkout: place.checkout, git: place.git };
}

function workspaceCommand(name = "workspace"): Command {
  const ws = new Command(name)
    .description("Your Trail workspaces: their repos, the team page and the invite link")
    .argument("[dir]", "repository root", ".")
    .option("--json", "output as JSON")
    .action(async (dir: string, opts: { json?: boolean }) => {
      const repo = resolve(dir);
      const all = readClouds();
      if (!all.length) {
        console.log(`· ${CLOUD_DISABLED}`);
        return;
      }
      const here = workspaceRepo(repo);
      const seen: Array<{ cloud: Cloud; me: Me }> = [];
      for (const cloud of all) {
        const me = await fetchMe(cloud);
        if (isError(me)) {
          console.error(`✗ ${all.length > 1 ? `${cloud.workspace.name}: ` : ""}${me.error}`);
          process.exitCode = 1;
          continue;
        }
        // What the workspace has now, for every command that reads cloud.json.
        const fresh = { ...cloud, workspace: me.workspace, repos: me.repos.map((r) => r.key) };
        writeCloud(fresh);
        seen.push({ cloud: fresh, me });
      }
      if (!seen.length) return;
      // The workspace this repo goes to, else the newest; every one when there are several.
      const mine = here.git ? cloudIn(seen.map((x) => x.cloud), here.key) : null;
      if (opts.json) {
        const pick = seen.find((x) => mine && sameWorkspace(x.cloud, mine)) ?? seen[0];
        console.log(JSON.stringify(seen.length > 1 ? { ...pick.me, workspaces: seen.map((x) => x.me.workspace) } : pick.me, null, 2));
        return;
      }
      let width = here.name.length + 3;
      seen.forEach(({ cloud, me }, i) => {
        if (i > 0) console.log("");
        console.log(`${me.workspace.name}${seen.length > 1 ? ` (${me.workspace.slug})` : ""} · ${me.workspace.url}`);
        console.log(`invite  ${me.workspace.invite_url}`);
        console.log("");
        width = Math.max(...me.repos.map((r) => r.name.length), here.name.length) + 3;
        for (const r of me.repos) {
          const by = r.added_by ? ` · added by ${r.added_by}` : "";
          // A repo in two workspaces goes to one from this machine: the newest link.
          const elsewhere = seen.length > 1 && cloudIn(seen.map((x) => x.cloud), r.key) !== cloud ? " · goes to another workspace from here" : "";
          console.log(`  ✓ ${r.name.padEnd(width)}${r.learnings} learning${r.learnings === 1 ? "" : "s"}${by}${elsewhere}`);
        }
      });
      if (here.git && !mine) {
        const where = seen.length > 1 ? "in any of your workspaces" : "in the workspace";
        console.log(`  · ${here.name.padEnd(width)}not ${where} · ${cmd("graft workspace add")}${seen.length > 1 ? " --to <slug>" : ""} shares its learnings`);
      } else if (here.git) printLines(leftOutLines(here.checkout));
    });
  ws.command("add")
    .description("Add this repo to a workspace and share its learnings")
    .argument("[dir]", "repository root", ".")
    .option("--to <slug>", "the workspace, when this machine is in more than one")
    .action(async (dir: string, opts: { to?: string }) => {
      const repo = resolve(dir);
      const all = readClouds();
      if (!all.length) {
        console.error(`✗ ${CLOUD_DISABLED}`);
        process.exitCode = 1;
        return;
      }
      const here = workspaceRepo(repo);
      if (!here.git) {
        console.error("✗ not a git repository");
        process.exitCode = 1;
        return;
      }
      const cloud = opts.to !== undefined ? all.find((c) => c.workspace.slug === opts.to) : all.length === 1 ? all[0] : undefined;
      if (!cloud) {
        if (opts.to !== undefined) console.error(`✗ not connected to a workspace "${opts.to}" · ${cmd("graft workspace")} lists them`);
        else console.error(`✗ this machine is in ${all.length} workspaces · pick one: ${cmd("graft workspace add")} --to <${all.map((c) => c.workspace.slug).join("|")}>`);
        process.exitCode = 1;
        return;
      }
      // One workspace per repo on this machine: moving it is a logout of the other first.
      const now = cloudIn(all, here.key);
      if (now && !sameWorkspace(now, cloud)) {
        console.error(`✗ ${here.name} already goes to workspace ${now.workspace.name} · ${cmd("graft logout")} --workspace ${now.workspace.slug} first to send it to ${cloud.workspace.name}`);
        process.exitCode = 1;
        return;
      }
      const added = await addRepo(cloud, { key: here.key, name: here.name });
      if (isError(added)) {
        console.error(`✗ ${added.error}`);
        process.exitCode = 1;
        return;
      }
      const next: Cloud = { ...cloud, repos: added.repos.map((r) => r.key) };
      writeCloud(next);
      rememberRepo(repo);
      const res = await syncRepo(here.checkout, next);
      if (isError(res)) {
        console.error(`✓ added ${here.name} to ${cloud.workspace.name} · its learnings go up in the background (${res.error})`);
        return;
      }
      console.error(`✓ added ${here.name} to ${cloud.workspace.name} · shared ${res.learnings} learning${res.learnings === 1 ? "" : "s"}`);
      for (const l of leftOutLines(here.checkout)) console.error(l);
      console.error(`· ${cloud.workspace.url}`);
    });
  return ws;
}

/**
 * One line per learning of this repo's that the workspace doesn't get because
 * it looks like it holds a secret: named, with what was seen, never the
 * secret. Nothing when there are none or git can't read the repo.
 */
function leftOutLines(checkout: string): string[] {
  const out = workspaceLearnings(checkout)?.leftOut ?? [];
  return out.map((l) => `  · left out: ${flatLine(l.name, 200)}${l.ref ? ` (on ${flatLine(l.ref, 120)})` : ""}: looks like it holds a secret (${l.why}). Take the secret out and commit, and it goes up with the next sync`);
}

/* -------------------------------------------------------------------------- */
/* trail team · trail check                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Fold a long line at `width`, indenting what wraps. The text holds a
 * learning's or a teammate's words, and any word can start a line, so it's
 * one line first and no word starts with a `[trail]`-style marker (flatten.ts).
 */
function wrap(text: string, width: number, indent: string): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of unmarkedWords(text)) {
    if (line && line.length + 1 + word.length > width) {
      out.push(line);
      line = indent + word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out;
}

function teamCommand(name = "team"): Command {
  return new Command(name)
    .description("What the team learned this week, who's working on what, and where work overlaps")
    .argument("[dir]", "repository root", ".")
    .option("--days <n>", "how far back to look", "7")
    .option("--json", "output as JSON")
    .action(async (dir: string, opts: { days: string; json?: boolean }) => {
      const repo = resolve(dir);
      const days = Math.max(1, Math.min(90, Number(opts.days) || 7));
      const here = workspaceRepo(repo);
      // The workspace this repo goes to, else the newest one this machine is in.
      const cloud = (here.git ? cloudForRepo(here.key) : null) ?? readCloud();
      if (!cloud) {
        localTeam(repo, days, opts.json === true);
        return;
      }
      maybeSyncInBackground(repo);
      const t = await fetchTeam(cloud, { repo: cloud.repos.includes(here.key) ? here.key : undefined, days });
      if (isError(t)) {
        console.error(`✗ ${t.error}`);
        process.exitCode = 1;
        return;
      }
      if (opts.json) {
        console.log(JSON.stringify(t, null, 2));
        return;
      }
      const period = days === 7 ? "this week" : `the last ${days} days`;
      console.log(`${period} in ${t.repo || t.workspace}`);
      console.log(
        `${t.people} ${t.people === 1 ? "person" : "people"} · ${t.sessions} session${t.sessions === 1 ? "" : "s"} · ` +
          `${t.new_learnings} new learning${t.new_learnings === 1 ? "" : "s"} · reused ${t.reused}×`,
      );
      if (t.members.length) {
        console.log("");
        const nameW = Math.max(...t.members.map((m) => m.name.length)) + 3;
        const topicW = Math.min(36, Math.max(...t.members.map((m) => m.topics.join(", ").length)) + 3);
        for (const m of t.members) {
          const learnings = m.learnings ? `${m.learnings} learning${m.learnings === 1 ? "" : "s"}` : "";
          const reused = m.reused ? `  reused ${m.reused}×` : "";
          console.log(`  ${m.name.padEnd(nameW)}${m.topics.join(", ").padEnd(topicW)}${learnings.padEnd(12)}${reused}`.trimEnd());
        }
      }
      const overlaps = [...t.overlaps.map((o) => o.text), ...branchOverlapTexts(repo)];
      if (overlaps.length) {
        console.log("\noverlap");
        for (const o of overlaps) for (const [i, l] of wrap(o, 66, "    ").entries()) console.log(i === 0 ? `  ● ${l}` : l);
      }
      if (t.url) console.log(`\n  team page: ${t.url}`);
    });
}

/** Pairs of teammates' pushed branches that change the same files, from this clone's branch cache. */
function branchOverlapTexts(repo: string, now = Date.now()): string[] {
  const branches = readBranchCache(repo)?.branches ?? [];
  const out: string[] = [];
  for (let i = 0; i < branches.length; i++) {
    for (let j = i + 1; j < branches.length; j++) {
      const a = branches[i]!;
      const b = branches[j]!;
      if (!a.author || !b.author || a.author === b.author) continue;
      const shared = a.files.filter((f) => !f.startsWith(".trail/") && b.files.includes(f));
      if (!shared.length) continue;
      const files = shared.length <= 2 ? shared.join(" and ") : `${shared.slice(0, 2).join(", ")} and ${shared.length - 2} more`;
      out.push(
        `${a.author}'s ${a.ref.replace(/^origin\//, "")} (pushed ${pushedWhen(a.at, now)}) and ${b.author}'s ${b.ref.replace(/^origin\//, "")} (pushed ${pushedWhen(b.at, now)}) both change ${files}`,
      );
      if (out.length >= 5) return out;
    }
  }
  return out;
}

/**
 * `trail team` before this machine is connected: what this clone can see on
 * its own. Who wrote which learnings lately, and where teammates' pushed
 * branches overlap. Reuse and the team page need the workspace.
 */
function localTeam(repo: string, days: number, json: boolean): void {
  maybeRefreshBranches(repo);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const recent = listNotes(repo).filter((n) => n.scope === "repo" && n.date >= since);
  const byAuthor = new Map<string, Note[]>();
  for (const n of recent) byAuthor.set(n.author || "someone", [...(byAuthor.get(n.author || "someone") ?? []), n]);
  const overlaps = branchOverlapTexts(repo);
  if (json) {
    console.log(JSON.stringify({ days, learnings: recent.length, members: [...byAuthor].map(([name, ns]) => ({ name, learnings: ns.length, titles: ns.map((n) => n.title) })), overlaps }, null, 2));
    return;
  }
  const here = workspaceRepo(repo);
  console.log(`${days === 7 ? "this week" : `the last ${days} days`} in ${here.name} · from this clone`);
  console.log(`${byAuthor.size} ${byAuthor.size === 1 ? "person" : "people"} · ${recent.length} new learning${recent.length === 1 ? "" : "s"}`);
  if (byAuthor.size) {
    console.log("");
    const nameW = Math.max(...[...byAuthor.keys()].map((k) => k.length)) + 3;
    for (const [name, ns] of byAuthor) {
      const latest = ns[0]!.title.length > 40 ? `${ns[0]!.title.slice(0, 39)}…` : ns[0]!.title;
      console.log(`  ${name.padEnd(nameW)}${latest.padEnd(42)}${ns.length} learning${ns.length === 1 ? "" : "s"}`);
    }
  }
  if (overlaps.length) {
    console.log("\noverlap");
    for (const o of overlaps) for (const [i, l] of wrap(o, 66, "    ").entries()) console.log(i === 0 ? `  ● ${l}` : l);
  }
  // Upstream ends with "reuse and the team page, across your repos, are in a Trail workspace":
  // Trail cloud is permanently off in this fork, so that pointer is left out.
  printLines(cloudLines(repo, { command: "check" }));
}

function teamCheckCommand(name = "check"): Command {
  return new Command(name)
    .description("Check your branch's diff against the learnings that bear on it: this repo's, yours, and the skills")
    .argument("[dir]", "repository root", ".")
    .option("--base <ref>", "compare against where the branch left this ref (default: origin's default branch)")
    .option("--json", "output as JSON")
    .action(async (dir: string, opts: { base?: string; json?: boolean }) => {
      await runTeamCheck(resolve(dir), opts);
    });
}

/** A unified diff without the sections for `.trail/` files: a learning is never the change being checked. */
function withoutTrailFiles(diff: string): string {
  return diff
    .split(/(?=^diff --git )/m)
    .filter((part) => !/^diff --git a\/\.trail\//.test(part))
    .join("");
}

/**
 * `trail check`, on this machine: the branch's diff against the learnings in
 * the repo's `.trail/` (teammates' pushed branches included), this person's
 * own, and the repo's skills. No sign-in, no server. Exits 1 on a conflict.
 */
async function runTeamCheck(dir: string, opts: { base?: string; json?: boolean }): Promise<void> {
  // From the top of the checkout: git names changed files from there, and a learning's touches have to
  // line up with them exactly to fail the check. From a folder inside, none ever would.
  const repo = checkoutRoot(dir) ?? dir;
  const d = branchDiff(repo, opts.base);
  if (!d) {
    console.error("✗ not a git repository");
    process.exitCode = 1;
    return;
  }
  const files = d.files.filter((f) => !f.startsWith(".trail/"));
  const me = noteAuthor(repo);
  // Learnings this branch changed, as they were before it: the check reads those,
  // and changing a teammate's is a finding of its own.
  const atBase = learningsAtBase(repo, d.from, d.files);
  const edits = teammateEdits(repo, atBase, me);
  if (files.length === 0 && edits.length === 0) {
    console.log(`· nothing to check: no changes against ${d.base}`);
    return;
  }
  maybeRefreshBranches(repo);
  if (d.truncated) console.error("⚠ the diff is over 400 KB; only the first 400 KB is checked");
  // Replaced and retired learnings are left out after the swap, so a branch can't retire a learning by editing it.
  const notes = withBaseLearnings(listNotes(repo), atBase);
  const r = checkLocally({ diff: withoutTrailFiles(d.diff), files, notes, skills: listSkills(repo), asker: me, committed: committedAtBase(repo, d.from) });
  r.findings.unshift(...edits);
  // Only learnings the workspace gets: a personal one's file name carries its title.
  const personal = new Set(notes.filter((n) => n.scope === "personal").map((n) => n.path));
  const sources = r.findings.map((f) => f.source).filter((s) => s.path && !personal.has(s.path));
  recordActivity({
    repo: repoPlace(repo).key,
    kind: "check",
    asker: me,
    session: sessionKey(repo) ?? `${me}-${new Date().toISOString().slice(0, 10)}`,
    file_count: files.length,
    shown_paths: [...new Set(sources.map((s) => learningFileName(s.path!)))],
    shown_authors: [...new Set(sources.map((s) => s.author ?? ""))],
    at: new Date().toISOString(),
  });
  const overlaps = overlapsWith(repo, files, me).slice(0, 3);
  if (opts.json) {
    console.log(JSON.stringify({ ...r, overlaps }, null, 2));
  } else {
    printCheck(r);
    if (overlaps.length) console.log(`\n${overlaps.map((o) => formatOverlap(o)).join("\n")}`);
    printLines(cloudLines(repo, { command: "check" }));
  }
  maybeSyncInBackground(repo);
  if (r.findings.some((f) => f.verdict === "conflict")) process.exitCode = 1;
}

function printCheck(r: CheckResult): void {
  console.log(
    `checking ${r.files} changed file${r.files === 1 ? "" : "s"} against ${r.notes} learning${r.notes === 1 ? "" : "s"} and ${r.skills} skill${r.skills === 1 ? "" : "s"}\n`,
  );
  const conflicts = r.findings.filter((f) => f.verdict === "conflict");
  const leads = r.findings.filter((f) => f.verdict === "lead");
  for (const f of [...conflicts, ...leads, ...r.findings.filter((x) => x.verdict === "follows")]) {
    const mark = f.verdict === "conflict" ? "✗" : f.verdict === "lead" ? "●" : "✓";
    console.log(`${mark} ${f.file}${f.line ? `:${f.line}` : ""}`);
    console.log(`  ${f.summary}`);
    if (f.why) console.log(`  worth a look, can't fail the check: ${f.why}`);
    if (f.replacedBy) console.log(`  this branch replaces it with ${f.replacedBy.id} ("${f.replacedBy.title}"), which counts once it's on the base branch: until then, say why in the PR`);
    const s = f.source;
    if (f.verdict !== "follows" && s.quote) {
      const who = [s.author, s.date ? shortDate(s.date) : ""].filter(Boolean).join(" · ");
      for (const l of wrap(`${who ? `${who}: ` : ""}${s.quote}`, 70, "  ")) console.log(`  ${l.trimStart()}`);
    }
  }
  if (r.findings.length === 0) console.log("✓ no learning bears on this change");
  console.log("");
  console.log(
    conflicts.length
      ? `· ${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"} · fix ${conflicts.length === 1 ? "it" : "them"}, or say why in the commit message or PR description`
      : `· no conflicts${leads.length ? ` · ${leads.length} worth a look` : ""}`,
  );
}

/** Tokens saved by this repo's agent sessions touched in the last 7 days. */
function savedThisWeek(repo: string, now = Date.now()): number {
  const since = now - 7 * 24 * 60 * 60 * 1000;
  let total = 0;
  for (const id of listSessionIds(repo)) {
    try {
      if (statSync(join(sessionDir(repo), `${id}.json`)).mtimeMs < since) continue;
    } catch {
      continue;
    }
    total += readSession(repo, id).savedTokens ?? 0;
  }
  return total;
}

/** 212345 → `212k`, 1_250_000 → `1.3M`. */
function shortCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

/**
 * `trail status`: what was `graft stats`, on one
 * screen. The code map and whether it matches the code, the learnings for
 * this repo, the workspace, and what the agents saved this week.
 */
function statusCommand(name = "status"): Command {
  return new Command(name)
    .description("Code map, learnings and tokens saved, on one screen")
    .argument(...DIR_ARG)
    .option("--json", "machine-readable output")
    .action(async (dirArg: string | undefined, opts: { json?: boolean }) => {
      const repo = queryRoot(dirArg);
      const graph = loadGraphCached(contextDirFor(repo, program.opts<GlobalOpts>().dir));
      const g = graph ? await engineFrom().checkGraph(repo) : null;
      const fresh = g && !g.missing ? g.ok : null;
      const kept = keepsNotes(repo);
      // Only what still holds: a retired, held or replaced learning reaches no agent.
      const all = kept ? liveLearnings(listNotes(repo)) : [];
      const inRepo = all.filter((n) => n.scope === "repo" && !n.ref).length;
      const onBranches = all.filter((n) => n.ref).length;
      const personal = all.filter((n) => n.scope === "personal").length;
      const clouds = readClouds();
      // The workspace this repo goes to, else the newest one this machine is in.
      const cloud = cloudIn(clouds, repoPlace(repo).key) ?? clouds[0] ?? null;
      const shared = cloud ? inWorkspace(repo, cloud) : false;
      const saved = savedThisWeek(repo);

      if (opts.json) {
        console.log(
          JSON.stringify(
            {
              codeMap: graph ? { nodes: graph.meta.nodeCount, inSync: fresh } : null,
              learnings: kept ? { repo: inRepo, branches: onBranches, personal } : null,
              workspace: cloud ? { name: cloud.workspace.name, url: cloud.workspace.url, repos: cloud.repos.length, thisRepo: shared } : null,
              week: { savedTokens: saved },
            },
            null,
            2,
          ),
        );
        return;
      }
      const fmt = (x: number) => x.toLocaleString("en-US");
      const row = (k: string, v: string) => console.log(`${k.padEnd(11)} ${v}`);
      if (!graph) row("code map", `✗ not built · run ${cmd("graft build")}`);
      else if (fresh === false) row("code map", `⚠ ${fmt(graph.meta.nodeCount)} nodes · behind the code, refreshed on the next query`);
      else row("code map", `✓ ${fmt(graph.meta.nodeCount)} nodes · in sync with the code`);
      if (kept) {
        const parts = [`${inRepo} added to this repo, in ${LEARNINGS_DIR}/`];
        if (onBranches) parts.push(`${onBranches} on teammates' branches`);
        if (personal) parts.push(`${personal} just for you, on this machine`);
        row("learnings", parts.join(" · "));
      }
      if (!cloud) {
        if (cloudEnabled()) row("workspace", `not signed in · run ${cmd("graft login")} to share learnings with your team`);
      } else if (cloud.via === "connect") {
        row("workspace", `${cloud.workspace.name} · gets a summary of the repos you run ${cmd("graft init")} --connect in · ${cloud.workspace.url}`);
      } else
        row(
          "workspace",
          `${cloud.workspace.name} · ${cloud.repos.length} repo${cloud.repos.length === 1 ? "" : "s"}${shared ? ", this one included" : `, not this one (${cmd("graft workspace add")})`} · ${cloud.workspace.url}${clouds.length > 1 ? ` · ${clouds.length - 1} more workspace${clouds.length === 2 ? "" : "s"} (${cmd("graft workspace")})` : ""}`,
        );
      row("this week", saved > 0 ? `~${shortCount(saved)} tokens saved` : "nothing saved yet");
      // Phase 2 (4.17, D137): Codex's trust of Trail's hooks, and why it keeps nothing new there yet.
      for (const l of codexStatusLines()) row("codex", l);
    });
}

if (TRAIL) {
  for (const c of [teamCheckCommand(), teamCommand()]) program.addCommand(c.helpGroup(GROUP.memory));
  // Hidden while Trail cloud is off (always, in this fork): `login` only refuses.
  for (const c of [loginCommand(), workspaceCommand(), logoutCommand()]) program.addCommand(c.helpGroup(GROUP.cloud), { hidden: !cloudEnabled() });
  program.addCommand(statusCommand().helpGroup(GROUP.setup));

  // Help lists the groups in this order, and the commands within each.
  const order = ["ask", "grep", "skeleton", "callers", "map", "note", "check", "team", "skills", "init", "build", "status", "where", "upgrade", "uninstall", "telemetry", "workspace", "login", "logout", "blast"];
  const rank = (c: Command) => {
    const i = order.indexOf(c.name());
    return i === -1 ? order.length : i;
  };
  (program.commands as Command[]).sort((a, b) => rank(a) - rank(b));

  // One line each in the list; `trail <command> --help` keeps the long text.
  const summaries: Record<string, string> = {
    ask: "ranked answer, with the code inlined at each file:line",
    grep: "every occurrence, grouped by enclosing symbol",
    skeleton: "a file's whole API in ~200 tokens",
    callers: "who calls it, or what it calls with --direction out",
    map: "directory clusters, hubs and hotspots",
    note: "save what this session worked out, as a learning in .trail/",
    skills: "the steps that worked, kept as skills when you say so · on, off, show, forget",
    init: "wire trail into your agents",
    build: "rebuild the code map · --check fails if it's stale",
    status: "code map, learnings and tokens saved",
    where: "where this repo's map and settings are kept, in your profile or the repo",
    upgrade: "disabled in this fork: get the latest installer kit from the release page",
    uninstall: "remove everything trail or graft wrote to this repo",
    telemetry: "anonymous usage stats: permanently off",
    check: "check your diff against this repo's learnings and yours",
    team: "what the team learned this week, and where work overlaps",
    workspace: "your workspace's repos, team page and invite link",
    login: "sign this laptop in to your Trail workspace, in the browser",
    logout: "disconnect this machine from its workspace",
    blast: "what depends on the lines this diff touched",
  };
  for (const c of program.commands) if (summaries[c.name()]) c.summary(summaries[c.name()]!);
  program.addHelpText("after", "\ntrail <command> --help for flags · every graft command still works");
}

// `build --deep` is the one command the LLM options act on, so its own help lists them too.
program.commands.find((c) => c.name() === "build")?.configureHelp({ showGlobalOptions: true });
// The top-level -h works but is not listed among the global options. Added last:
// every subcommand copies the program's help option when it is created, and keeps
// its own listed `-h, --help`.
program.addHelpOption(program.createOption("-h, --help", "display help for command").hideHelp());

// `graft /h` and `graft /help`: the Windows-style spelling of `graft help`, same
// output (and `/h <command>` like `help <command>`). Hidden, so no help lists them.
for (const name of ["/h", "/help"]) {
  program
    .command(name, { hidden: true })
    .description("Show the help — the same as `graft help`")
    .argument("[command...]", "the command to show the help of")
    .action((words: string[]) => {
      let target: Command = program;
      for (const word of words) {
        const next = (target.commands as Command[]).find((c) => c.name() === word || c.aliases().includes(word));
        if (!next) {
          if (TRAIL) break;
          // `graft help nope`: the same error and hint as `graft nope`, not the help.
          target.error(`error: unknown command '${word}'`, { exitCode: 1, code: "commander.unknownCommand" });
        }
        target = next!;
      }
      target.outputHelp();
    });
}
if (!TRAIL) installGraftHelp(program);

// Commander's implicit `help <command>` only looks one level down, so
// `graft help config exclude-dirs` would print `config`'s help, and it prints the
// whole help as an error for `graft help nope`. The hidden `/help` above walks the
// whole path and reports an unknown command; hand `help <command…>` to it (trail:
// only a multi-word one).
if (process.argv[2] === "help" && process.argv.length > (TRAIL ? 4 : 3)) process.argv.splice(2, 1, "/help");

// Only global options and no command (`graft --model x`): say what is missing
// rather than dumping the whole help as an error.
const globalValueOptions = program.options
  .filter((o) => o.required || o.optional)
  .flatMap((o) => [o.long, o.short].filter((f): f is string => Boolean(f)));
const noCommand = missingCommandHint(process.argv.slice(2), globalValueOptions, brand());
if (noCommand) {
  console.error(noCommand);
  process.exit(1);
}

program.parseAsync(process.argv).catch(async (err) => {
  console.error(err instanceof Error ? err.message : err);
  // An `init --pair` that crashed part way: its page shows that it stopped instead of reading on.
  await livePair?.fail("crashed");
  process.exit(1);
});
