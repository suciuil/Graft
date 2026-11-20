/**
 * "Which model is the agent in front of me running?", asked of the host itself.
 *
 * Graft's honest answer to that question has always come from the agent: the
 * `--agent-model` flag, or the `model` argument over MCP. Measured against real
 * usage, that ask is mostly ignored — on one machine's history, 349 of 361 MCP
 * calls omitted it, and every one was filed unpriced. The instruction is not
 * going to start working by being repeated more loudly.
 *
 * This module is the fallback for the hosts that write the answer down
 * somewhere graft can read:
 *
 *   - Kilo Code   — a SQLite session row  (`kilo-session.ts`), reached over MCP.
 *   - VS Code     — a chat session log    (`vscode-session.ts`), reached by the
 *                   agent running the CLI in the integrated terminal, which is
 *                   how GitHub Copilot uses graft since graft registers no MCP
 *                   server for it.
 *   - JetBrains   — Copilot's agent-session store (`jetbrains-session.ts`),
 *                   reached the same way from an IDE terminal.
 *   - Copilot CLI — its session event log (`copilot-cli-session.ts`), written
 *                   by the standalone `copilot` CLI and by VS Code chats run
 *                   through the Copilot CLI agent host (read by the `vscode`
 *                   source there).
 *
 * A registry rather than two call sites because the two surfaces that need it
 * are different (MCP dispatch, CLI `noteQuery`) while the question is identical,
 * and because a third host is then one entry rather than another bespoke branch
 * in a pricing path.
 *
 * ## The invariant this stays inside
 *
 * `ledger.ts` forbids pricing from a STANDING DECLARATION — a model written once
 * into a config file, still pricing confidently months after the user moved on,
 * indistinguishable on screen from a correct figure. Every source here is the
 * opposite: written by the host, per session, naming the model of the
 * conversation that is calling graft right now. It goes stale by disappearing
 * (the session stops being recent) rather than by lying, which is why each
 * reader enforces its own freshness window.
 *
 * Everything is best-effort. A reader that throws, finds nothing, or runs on a
 * host that isn't there yields null, and null means exactly today's behaviour:
 * tokens, no dollars.
 */
import { kiloSessionModel } from './kilo-session.js';
import { inVsCodeTerminal, vscodeSessionModel } from './vscode-session.js';
import { inJetBrainsTerminal, jetbrainsSessionModel } from './jetbrains-session.js';
import { copilotCliSessionModel } from './copilot-cli-session.js';
import { callingAgent } from './auto.js';

export interface HostModelSource {
  /** Which host this reads. Diagnostic only — never shown in a price. */
  id: string;
  /**
   * Whether this source applies to the process graft is running in.
   *
   * Deliberately separate from `read`: "is this host even here" is a cheap
   * environment question, while reading is filesystem work. It is also the gate
   * that stops one host's record pricing another host's session — the mistake
   * `mcp/client.ts` documents for the per-model table.
   */
  applies(env: NodeJS.ProcessEnv): boolean;
  /** The model this host says it is running for `repo`, or null. */
  read(repo: string, opts: HostModelOpts): string | null;
}

export interface HostModelOpts {
  env?: NodeJS.ProcessEnv;
  home?: string;
  now?: number;
  /**
   * The MCP client name from the `initialize` handshake, or null off that
   * surface. Threaded in rather than imported so this module stays usable from
   * the CLI, which never performs a handshake.
   */
  mcpClient?: string | null;
}

/** Kilo's own loose match on the handshake name, kept here so the registry does
 * not depend on the MCP layer. See `mcp/client.ts` for why it is a substring
 * match: the string is the host's to choose and has varied across releases. */
function isKilo(name: string | null | undefined): boolean {
  return typeof name === 'string' && name.toLowerCase().replace(/[\s_-]+/g, '').includes('kilo');
}

/**
 * A shell Kilo spawned for its agent: Kilo (the official extension, its CLI, and
 * forks such as `automotive.kilo-code`) exports `KILO=1` and `KILO_PID` to every
 * command its agent runs. That is the CLI's only evidence of Kilo — no handshake
 * happens there, and Kilo sets no `TERM_PROGRAM`.
 */
export function inKiloShell(env: NodeJS.ProcessEnv): boolean {
  return env.KILO === '1' || /^\d+$/.test(env.KILO_PID?.trim() ?? '');
}

/**
 * The sources, in priority order.
 *
 * Kilo first because it is the more specific claim: it is only consulted when
 * the MCP handshake actually said "Kilo", or the CLI runs in a shell Kilo's
 * agent spawned, whereas the VS Code reader applies to any terminal inside the
 * editor — and Kilo's agent shell, running inside VS Code, can look like one.
 * The host that named itself wins over the one merely inferred from the editor.
 */
export const HOST_MODEL_SOURCES: HostModelSource[] = [
  {
    id: 'kilo',
    applies: (env) => inKiloShell(env), // the CLI in Kilo's agent shell; over MCP, `mcpClient` below.
    read: (repo, opts) => kiloSessionModel(repo, opts),
  },
  {
    id: 'vscode',
    applies: (env) => inVsCodeTerminal(env),
    read: (repo, opts) => vscodeSessionModel(repo, opts),
  },
  {
    id: 'jetbrains',
    applies: (env) => inJetBrainsTerminal(env),
    read: (repo, opts) => jetbrainsSessionModel(repo, opts),
  },
  {
    // The Copilot CLI outside VS Code (inside it, the `vscode` reader already
    // consults the same session store, comparing it with the chat panel's).
    id: 'copilot-cli',
    applies: (env) => !inVsCodeTerminal(env) && callingAgent(env) === 'copilot',
    read: (repo, opts) => copilotCliSessionModel(repo, opts),
  },
];

/**
 * The model the HOST says it is running for `repo`, or null when none can say.
 *
 * Never throws: a source that fails is a source that answered null, because a
 * dollar figure is never worth failing a retrieval over.
 */
export function hostModelFor(repo: string, opts: HostModelOpts = {}): string | null {
  const env = opts.env ?? process.env;
  for (const source of HOST_MODEL_SOURCES) {
    // Over MCP, Kilo is gated on the handshake rather than the environment: its
    // server is spawned by the client that just named itself, and that name is
    // the evidence of which host it is serving. Off MCP (the CLI) the shell Kilo
    // spawned says so instead (`inKiloShell`).
    const applies =
      source.id === 'kilo'
        ? opts.mcpClient != null
          ? isKilo(opts.mcpClient)
          : source.applies(env)
        : source.applies(env);
    if (!applies) continue;
    try {
      const model = source.read(repo, opts);
      if (model && model.trim()) return model.trim();
    } catch {
      // Next source; a price is never worth failing a turn over.
    }
    // Kilo's shell inherits VS Code's env, so a later source would price Kilo's turn at another host's model.
    if (source.id === 'kilo') return null;
  }
  return null;
}
