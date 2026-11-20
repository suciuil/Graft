/**
 * Reading the running model out of the Copilot CLI's own session store.
 *
 * VS Code 1.146 can run a chat through the Copilot CLI agent host, which writes
 * neither a `chatSessions/*.jsonl` file nor Copilot Chat's `ccreq` log lines —
 * so every graft call from such a chat was filed under "GitHub Copilot" with
 * tokens and no dollars. Its transcript is `~/.copilot/session-state/<id>/`
 * (`workspace.yaml` + `events.jsonl`); the fixtures copy the shapes found there.
 */
import "./isolate.js";
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  cliSessionModelFrom,
  copilotCliHit,
  copilotCliSessionModel,
  sessionWorkspace,
} from '../src/hosts/copilot-cli-session.js';
import { vscodeSessionModel } from '../src/hosts/vscode-session.js';
import { hostModelFor } from '../src/hosts/host-model.js';
import { MAX_SESSION_AGE_MS } from '../src/hosts/kilo-session.js';
import { tmpRepo } from './helpers.js';

const ev = (type: string, data: object, timestamp = '2026-11-20T12:26:00.000Z'): string =>
  JSON.stringify({ type, data, id: `e-${Math.random()}`, timestamp, parentId: null });

/** A session as the agent host writes it: start, a user message, a tool call. */
function events(model: string, selected = model): string {
  return [
    ev('session.start', { sessionId: 's', version: 1, producer: 'copilot-agent', copilotVersion: '1.0.108-0', selectedModel: selected }),
    ev('user.message', { content: 'which model is gpt-6-luna?', responsesReasoning: { model } }),
    ev('assistant.message', { messageId: 'm1', content: '', model }),
    ev('tool.execution_start', { toolCallId: 't1', toolName: 'powershell', arguments: {}, model }),
  ].join('\n') + '\n';
}

function yaml(folder: string, gitRoot: string | null = folder): string {
  return [
    'id: c169a06f-3781-40b6-b879-c4e7a3bf7e61',
    `cwd: ${folder}`,
    ...(gitRoot ? [`git_root: ${gitRoot}`] : []),
    'client_name: vscode-agent-host',
    'name: provide me a detailed overview of the current project',
    'created_at: 2026-11-20T12:25:58.569Z',
  ].join('\n') + '\n';
}

/** One session in a scratch `~/.copilot/session-state`. */
function session(
  home: string,
  id: string,
  folder: string,
  body: string,
  ageMs = 0,
  gitRoot: string | null = folder,
): void {
  const dir = join(home, '.copilot', 'session-state', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'workspace.yaml'), yaml(folder, gitRoot));
  const file = join(dir, 'events.jsonl');
  writeFileSync(file, body);
  if (ageMs) {
    const when = (Date.now() - ageMs) / 1000;
    utimesSync(file, when, when);
  }
}

function setup(tag: string): { home: string; repo: string } {
  const home = tmpRepo(tag);
  const repo = join(home, 'repo');
  mkdirSync(repo, { recursive: true });
  return { home, repo };
}

// ── what one log names ────────────────────────────────────────────────────

test('the newest model-bearing event names the model; free text never does', () => {
  assert.equal(cliSessionModelFrom(events('claude-opus-5.5')), 'claude-opus-5.5');
  assert.equal(cliSessionModelFrom(ev('user.message', { content: 'use claude-opus-5.5' })), null);
  assert.equal(cliSessionModelFrom(''), null);
});

test('a mid-session model switch: the later model wins', () => {
  const text = events('claude-opus-5.5') + ev('session.model_change', { newModel: 'gpt-6-luna' }) + '\n';
  assert.equal(cliSessionModelFrom(text), 'gpt-6-luna');
  const after = text + ev('tool.execution_start', { toolName: 'powershell', model: 'gpt-6-luna' }) + '\n';
  assert.equal(cliSessionModelFrom(after), 'gpt-6-luna');
});

test('before the first call, the picked model counts; `auto` never does', () => {
  assert.equal(cliSessionModelFrom(ev('session.start', { selectedModel: 'claude-sonnet-5.5' })), 'claude-sonnet-5.5');
  assert.equal(cliSessionModelFrom(ev('session.start', { selectedModel: 'auto' })), null);
  // A router's usage record names what it actually served.
  const routed = ev('session.usage_record', { usage: { model: 'auto', responseModel: 'gpt-6-luna' } });
  assert.equal(cliSessionModelFrom(routed), 'gpt-6-luna');
});

test('a torn first or last line is skipped, not fatal', () => {
  const text = 'model":"x"}\n' + events('claude-opus-5.5') + '{"type":"tool.execution_start","data":{"mo';
  assert.equal(cliSessionModelFrom(text), 'claude-opus-5.5');
});

test('workspace.yaml folders, plain and quoted', () => {
  assert.deepEqual(sessionWorkspace(yaml('D:\\work\\VED-ChAIR')), {
    gitRoot: 'D:\\work\\VED-ChAIR',
    cwd: 'D:\\work\\VED-ChAIR',
  });
  assert.deepEqual(
    sessionWorkspace("cwd: 'D:\\work\\it''s'\ngit_root: \"D:\\\\work\"\n"),
    { gitRoot: 'D:\\work', cwd: "D:\\work\\it's" },
  );
  assert.deepEqual(sessionWorkspace('id: x\n'), { gitRoot: null, cwd: null });
});

// ── finding the session ───────────────────────────────────────────────────

test('a live session on the repo names its model', () => {
  const { home, repo } = setup('cli-live');
  session(home, 'c169a06f-3781-40b6-b879-c4e7a3bf7e61', repo, events('claude-opus-5.5'));
  assert.equal(copilotCliSessionModel(repo, { home, env: {} }), 'claude-opus-5.5');
});

test('a session on another repo, or a stale one, names nothing', () => {
  const { home, repo } = setup('cli-other');
  const other = join(home, 'other');
  mkdirSync(other);
  session(home, 'a', other, events('gpt-6-luna'));
  session(home, 'b', repo, events('claude-opus-5.5'), MAX_SESSION_AGE_MS + 60_000);
  assert.equal(copilotCliSessionModel(repo, { home, env: {} }), null);
});

test('a session started in a subdirectory, or graft run from one, still matches', () => {
  const { home, repo } = setup('cli-sub');
  const sub = join(repo, 'src');
  mkdirSync(sub);
  session(home, 'a', sub, events('claude-opus-5.5'));
  assert.equal(copilotCliSessionModel(repo, { home, env: {} }), 'claude-opus-5.5');
  assert.equal(copilotCliSessionModel(join(repo, 'src'), { home, env: {} }), 'claude-opus-5.5');
});

test('a session started above the repo (home folder, drive root) does not count', () => {
  // The CLI is routinely started in `~`, outside any repo: no git_root, and a
  // cwd that contains every project. It must not price calls on all of them.
  const { home, repo } = setup('cli-parent');
  session(home, 'a', home, events('gpt-6-luna'), 0, null);
  assert.equal(copilotCliSessionModel(repo, { home, env: {} }), null);
});

test('a git_root above the repo (one project of a monorepo) still counts', () => {
  const { home, repo } = setup('cli-mono');
  const project = join(repo, 'packages', 'app');
  mkdirSync(project, { recursive: true });
  session(home, 'a', repo, events('claude-opus-5.5'));
  assert.equal(copilotCliSessionModel(project, { home, env: {} }), 'claude-opus-5.5');
});

test('$COPILOT_HOME moves the store', () => {
  const { home, repo } = setup('cli-home');
  const alt = join(home, 'alt');
  session(alt, 'a', repo, events('claude-opus-5.5'));
  assert.equal(copilotCliSessionModel(repo, { home, env: {} }), null);
  assert.equal(copilotCliSessionModel(repo, { home, env: { COPILOT_HOME: join(alt, '.copilot') } }), 'claude-opus-5.5');
});

test('disagreeing live sessions: only the one mid-turn counts', () => {
  const { home, repo } = setup('cli-disagree');
  session(home, 'a', repo, events('claude-opus-5.5'), 60 * 60 * 1000);
  session(home, 'b', repo, events('gpt-6-luna'), 30 * 60 * 1000);
  assert.equal(copilotCliSessionModel(repo, { home, env: {} }), null, 'neither mid-turn');
  session(home, 'c', repo, events('gpt-6-luna'));
  // b and c agree but a disagrees; c alone is mid-turn.
  assert.equal(copilotCliSessionModel(repo, { home, env: {} }), 'gpt-6-luna');
});

test('COPILOT_AGENT_SESSION_ID picks the caller\'s own session', () => {
  const { home, repo } = setup('cli-own');
  session(home, 'mine', repo, events('claude-opus-5.5'), 30 * 60 * 1000);
  session(home, 'theirs', repo, events('gpt-6-luna'));
  assert.equal(copilotCliSessionModel(repo, { home, env: { COPILOT_AGENT_SESSION_ID: 'mine' } }), 'claude-opus-5.5');
  // A value that is not a session folder name is never used as a path.
  assert.equal(copilotCliSessionModel(repo, { home, env: { COPILOT_AGENT_SESSION_ID: '..\\x' } }), 'gpt-6-luna');
  // An id with no folder in the store falls back to the scan.
  assert.equal(copilotCliSessionModel(repo, { home, env: { COPILOT_AGENT_SESSION_ID: 'gone' } }), 'gpt-6-luna');
});

test('the caller\'s own session naming no model names nothing — never another session\'s model', () => {
  const { home, repo } = setup('cli-own-empty');
  session(home, 'mine', repo, ev('session.start', { selectedModel: 'auto' }) + '\n');
  session(home, 'theirs', repo, events('gpt-6-luna'));
  assert.equal(copilotCliSessionModel(repo, { home, env: { COPILOT_AGENT_SESSION_ID: 'mine' } }), null);
  // Nor when it has gone stale.
  session(home, 'mine', repo, events('claude-opus-5.5'), MAX_SESSION_AGE_MS + 60_000);
  assert.equal(copilotCliSessionModel(repo, { home, env: { COPILOT_AGENT_SESSION_ID: 'mine' } }), null);
});

test('the model is found past one huge tool result at the end of the log', () => {
  const { home, repo } = setup('cli-wide');
  const big = ev('tool.execution_complete', { toolCallId: 't1', result: { content: 'x'.repeat(400 * 1024) } });
  session(home, 'a', repo, events('claude-opus-5.5') + big + '\n');
  assert.equal(copilotCliHit(repo, { home, env: {} })?.model, 'claude-opus-5.5');
});

// ── through VS Code and the registry ──────────────────────────────────────

const appData = (home: string) => join(home, 'AppData', 'Roaming');

test('VS Code agent-host chat: priced through the vscode source', () => {
  // The reported case: no chatSessions file, no ccreq line, only the CLI store.
  const { home, repo } = setup('cli-vscode');
  session(home, 'a', repo, events('claude-opus-5.5'));
  const env = { APPDATA: appData(home), TERM_PROGRAM: 'vscode' };
  assert.equal(vscodeSessionModel(repo, { home, env, os: 'win32' }), 'claude-opus-5.5');
  assert.equal(hostModelFor(repo, { home, env }), 'claude-opus-5.5');
});

test('VS Code: the chat written last wins between a panel chat and an agent-host chat', () => {
  const { home, repo } = setup('cli-vs-panel');
  const storage = join(appData(home), 'Code', 'User', 'workspaceStorage', 'ws1');
  mkdirSync(join(storage, 'chatSessions'), { recursive: true });
  writeFileSync(join(storage, 'workspace.json'), JSON.stringify({ folder: pathToFileURL(repo).href }));
  const chat = join(storage, 'chatSessions', 'a.jsonl');
  writeFileSync(chat, `${JSON.stringify({ kind: 0, v: { requests: [{ requestId: 'r', modelId: 'gpt-6-luna' }] } })}\n`);
  const env = { APPDATA: appData(home), TERM_PROGRAM: 'vscode' };

  const old = (Date.now() - 60 * 60 * 1000) / 1000;
  utimesSync(chat, old, old);
  session(home, 'a', repo, events('claude-opus-5.5'));
  assert.equal(vscodeSessionModel(repo, { home, env, os: 'win32' }), 'claude-opus-5.5', 'agent host is newer');

  session(home, 'a', repo, events('claude-opus-5.5'), 2 * 60 * 60 * 1000);
  const now = Date.now() / 1000;
  utimesSync(chat, now, now);
  assert.equal(vscodeSessionModel(repo, { home, env, os: 'win32' }), 'gpt-6-luna', 'panel chat is newer');
});

test('standalone Copilot CLI: priced only when the shell is Copilot\'s', () => {
  const { home, repo } = setup('cli-registry');
  session(home, 'a', repo, events('claude-opus-5.5'));
  assert.equal(hostModelFor(repo, { home, env: {} }), null, 'plain shell: nothing');
  assert.equal(hostModelFor(repo, { home, env: { COPILOT_AGENT_SESSION_ID: 'zzz' } }), 'claude-opus-5.5');
  // Kilo's shell stands down for every later source.
  assert.equal(hostModelFor(repo, { home, env: { COPILOT_AGENT_SESSION_ID: 'zzz', KILO: '1' } }), null);
});
