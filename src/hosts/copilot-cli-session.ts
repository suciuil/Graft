/**
 * The model a GitHub Copilot CLI session is running, read from the session's
 * own event log.
 *
 * ## Why this exists
 *
 * Since VS Code 1.146 the Copilot chat panel can run its agent through the
 * Copilot CLI "agent host" (`copilot-runtime.exe --headless --stdio`, picker
 * entries such as `agent-host-copilotcli:claude-opus-5.5`). Such a chat writes
 * none of what {@link vscodeSessionModel} reads:
 *
 *   - no `chatSessions/<id>.jsonl` in the workspace storage, and
 *   - no `ccreq: … | success | <model> | … | [panel/…]` line in Copilot Chat's
 *     output log (the extension only logs its own housekeeping calls there,
 *     `[copilotLanguageModelWrapper/thinkingTitle]` on `gpt-4o-mini`).
 *
 * So every graft call such a chat made was filed under "GitHub Copilot" with
 * tokens and no dollars — the report that prompted this module, for a session
 * on `d:\work\VED-ChAIR` running Claude Opus 5.5.
 *
 * The runtime writes everything to the Copilot CLI's session store instead:
 *
 *   ~/.copilot/session-state/<session id>/          ($COPILOT_HOME when set)
 *     workspace.yaml   → cwd: D:\work\VED-ChAIR
 *                        git_root: D:\work\VED-ChAIR
 *                        client_name: vscode-agent-host
 *     events.jsonl     → append-only, one event per line; every assistant
 *                        message and tool call names its model:
 *                        {"type":"tool.execution_start","data":{…,"model":"claude-opus-5.5"},…}
 *
 * The standalone `copilot` CLI uses the same store, so the same reader serves it.
 *
 * ## Why reading it is a fact, not a guess
 *
 * Same argument as `vscode-session.ts` and `kilo-session.ts`: the log is written
 * by the host, per session, and the `tool.execution_start` line of the very
 * tool call that runs graft is appended before graft starts — so the newest
 * model in the log is the model that asked for this graft call. It ranks below
 * the agent's own `--agent-model`, and a session not written recently
 * ({@link MAX_SESSION_AGE_MS}) names nothing.
 *
 * ## What it does not claim
 *
 * Sessions are matched by their `git_root`/`cwd` (a `cwd` above the repo, such
 * as the home folder, never matches). Several live sessions on one
 * repo that disagree about the model name nothing unless exactly one of them was
 * written within the current turn — no price is better than the wrong one.
 */
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { MAX_SESSION_AGE_MS, dirKeys } from './kilo-session.js';

/** One model a session log names, and when the session was last written (epoch ms). */
export interface CopilotCliHit {
  model: string;
  at: number;
}

/** `auto` (with or without a route prefix) names a router, not a model. */
function isRouter(id: string): boolean {
  return /(^|\/)auto$/i.test(id);
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const concrete = (v: unknown): string | null => {
  const s = str(v);
  return s && !isRouter(s) ? s : null;
};

/**
 * The model one event names, or null.
 *
 * Only the fields the runtime writes for the model actually running are read —
 * never free text (a user message naming a model is just text in `content`):
 *
 *   - `tool.execution_start` / `tool.execution_complete` / `assistant.message`
 *     / `skill.invoked`: `data.model`, the model that issued the call. A
 *     subagent on another model is named here too, which is right: its tool
 *     call is the one running graft.
 *   - `session.usage_record`: `data.usage.model`, else the served
 *     `data.usage.responseModel` (what a router such as Auto resolved to).
 *   - `session.model_change`: `data.newModel`.
 *   - `session.start` / `session.resume`: `data.selectedModel`, the picker value
 *     before the first call.
 *   - `session.shutdown`: `data.currentModel`.
 */
function eventModel(e: Record<string, any>): string | null {
  const d = e?.data;
  if (!d || typeof d !== 'object') return null;
  switch (e.type) {
    case 'tool.execution_start':
    case 'tool.execution_complete':
    case 'assistant.message':
    case 'skill.invoked':
      return concrete(d.model);
    case 'session.usage_record':
      return concrete(d.usage?.model) ?? concrete(d.usage?.responseModel);
    case 'session.model_change':
      return concrete(d.newModel);
    case 'session.start':
    case 'session.resume':
      return concrete(d.selectedModel);
    case 'session.shutdown':
      return concrete(d.currentModel);
    default:
      return null;
  }
}

/**
 * The newest model an `events.jsonl` text names, or null.
 *
 * The file is append-only, so the last model-bearing event is the current one.
 * Lines that do not parse are skipped: the first line of a tail read starts
 * mid-event, and the last may still be being written.
 */
export function cliSessionModelFrom(text: string): string | null {
  let current: string | null = null;
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    let e: Record<string, any>;
    try {
      e = JSON.parse(t);
    } catch {
      continue;
    }
    const model = eventModel(e);
    if (model) current = model;
  }
  return current;
}

/** Where a session ran, from its `workspace.yaml`. */
export interface SessionWorkspace {
  /** The repository the session ran in, or null outside one. */
  gitRoot: string | null;
  /** The folder the session was started in. */
  cwd: string | null;
}

/**
 * {@link SessionWorkspace} from a `workspace.yaml`. Flat `key: value` lines
 * only — the file has no nesting — with the quoting YAML allows for a Windows
 * path.
 */
export function sessionWorkspace(yaml: string): SessionWorkspace {
  const value = (key: string): string | null => {
    const m = new RegExp(`^${key}:[ \\t]*(.*?)[ \\t]*$`, 'm').exec(yaml);
    if (!m) return null;
    let v = m[1];
    if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1).replace(/''/g, "'");
    else if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
      try {
        v = JSON.parse(v);
      } catch {
        v = v.slice(1, -1);
      }
    }
    v = v.trim();
    return v && v !== '~' && v !== 'null' ? v : null;
  };
  return { gitRoot: value('git_root'), cwd: value('cwd') };
}

/** Read at most the last `bytes` of a file; null when unreadable. */
function readTail(file: string, bytes: number): { text: string; whole: boolean } | null {
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    return { text: buf.toString('utf8'), whole: len === size };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // already gone
      }
    }
  }
}

/**
 * The model a session's event log names, reading only its end: logs reach many
 * megabytes, and the newest events are the ones that matter. A tail that holds
 * no model (one huge tool result can fill it) is widened once.
 */
function logModel(file: string): string | null {
  for (const bytes of [TAIL_BYTES, WIDE_TAIL_BYTES]) {
    const tail = readTail(file, bytes);
    if (!tail) return null;
    const model = cliSessionModelFrom(tail.text);
    if (model || tail.whole) return model;
  }
  return null;
}

const TAIL_BYTES = 256 * 1024;
const WIDE_TAIL_BYTES = 4 * 1024 * 1024;

/** Where the Copilot CLI keeps its sessions: `$COPILOT_HOME/session-state`, by default under `~/.copilot`. */
function sessionStateDir(home: string, env: NodeJS.ProcessEnv): string {
  const base = str(env.COPILOT_HOME) ?? join(home, '.copilot');
  return join(base, 'session-state');
}

function within(f: string, r: string): boolean {
  return r === f || r.startsWith(`${f}/`);
}

/** Whether any spelling of `folder` and of the repo satisfy `rel(folderKey, repoKey)`. */
function related(folder: string, repoKeys: Set<string>, rel: (f: string, r: string) => boolean): boolean {
  for (const f of dirKeys(folder)) {
    for (const r of repoKeys) if (rel(f, r)) return true;
  }
  return false;
}

/**
 * Whether a session ran on this repo.
 *
 * Its `git_root` may be the repo, contain it (graft indexing one project of a
 * monorepo) or lie inside it (graft indexing a folder of repos). Its `cwd` must
 * be the repo or lie inside it — never a parent: the CLI is routinely started
 * in the home folder or at a drive root, outside any repo, and such a session
 * would otherwise count as live on every repo below it.
 */
function sessionOnRepo(ws: SessionWorkspace, repoKeys: Set<string>): boolean {
  if (ws.gitRoot && related(ws.gitRoot, repoKeys, (f, r) => within(f, r) || within(r, f))) return true;
  return ws.cwd !== null && related(ws.cwd, repoKeys, (f, r) => within(r, f));
}

/** When a session's log was last written, or null. */
function mtimeOf(file: string): number | null {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

/** A session id as the runtime names its folders; anything else is not looked up as a path. */
const SESSION_ID = /^[0-9A-Za-z][0-9A-Za-z_-]{0,127}$/;

export interface CopilotCliOpts {
  home?: string;
  env?: NodeJS.ProcessEnv;
  now?: number;
  maxAgeMs?: number;
}

/**
 * The model a live Copilot CLI session on `repo` is running, with when that
 * session was last written, or null when none says so.
 *
 * When the shell names its own session (`COPILOT_AGENT_SESSION_ID`, the variable
 * `callingAgent` already treats as Copilot's) and that session is in the store,
 * it alone is read. Otherwise the fresh sessions on the repo (see
 * `sessionOnRepo`) are read, newest first. Never throws.
 */
export function copilotCliHit(repo: string, opts: CopilotCliOpts = {}): CopilotCliHit | null {
  try {
    const home = opts.home ?? homedir();
    const env = opts.env ?? process.env;
    const now = opts.now ?? Date.now();
    const maxAge = opts.maxAgeMs ?? MAX_SESSION_AGE_MS;
    const root = sessionStateDir(home, env);

    // The caller's own session, when the shell names one that is in the store,
    // is the only answer: one that names no model yet (or has gone stale) names
    // nothing, rather than lending this call another session's model.
    const own = str(env.COPILOT_AGENT_SESSION_ID);
    if (own && SESSION_ID.test(own) && existsSync(join(root, own))) {
      const file = join(root, own, 'events.jsonl');
      const mtime = mtimeOf(file);
      if (mtime === null || now - mtime > maxAge) return null;
      const model = logModel(file);
      return model ? { model, at: mtime } : null;
    }

    let entries: string[];
    try {
      entries = readdirSync(root);
    } catch {
      return null;
    }
    const repoKeys = dirKeys(repo);
    const candidates: Array<{ file: string; mtime: number }> = [];
    for (const entry of entries) {
      if (!SESSION_ID.test(entry)) continue;
      const dir = join(root, entry);
      const file = join(dir, 'events.jsonl');
      // Cheapest check first: most sessions in the store are old.
      const mtime = mtimeOf(file);
      if (mtime === null || now - mtime > maxAge) continue;
      const meta = join(dir, 'workspace.yaml');
      if (!existsSync(meta)) continue;
      let ws: SessionWorkspace;
      try {
        ws = sessionWorkspace(readFileSync(meta, 'utf8'));
      } catch {
        continue;
      }
      if (!sessionOnRepo(ws, repoKeys)) continue;
      candidates.push({ file, mtime });
    }

    candidates.sort((a, b) => b.mtime - a.mtime);
    const named: CopilotCliHit[] = [];
    for (const { file, mtime } of candidates.slice(0, MAX_SESSIONS_READ)) {
      const model = logModel(file);
      if (model) named.push({ model, at: mtime });
    }
    if (named.length === 0) return null;

    // Same rule as the VS Code and Kilo readers: sessions that agree are one
    // answer; sessions that disagree name nothing unless exactly one of them is
    // mid-turn.
    const newest = named[0];
    if (named.every((s) => s.model.toLowerCase() === newest.model.toLowerCase())) return newest;
    const active = named.filter((s) => now - s.at <= ACTIVE_TURN_MS);
    return active.length === 1 ? active[0] : null;
  } catch {
    return null;
  }
}

/** {@link copilotCliHit}, the model only. */
export function copilotCliSessionModel(repo: string, opts: CopilotCliOpts = {}): string | null {
  return copilotCliHit(repo, opts)?.model ?? null;
}

/** How recently a session log must have been written to count as mid-turn (mirrors the other readers). */
const ACTIVE_TURN_MS = 2 * 60 * 1000;

/** Session logs opened at most per call: they reach megabytes, and this runs on every retrieval. */
const MAX_SESSIONS_READ = 5;
