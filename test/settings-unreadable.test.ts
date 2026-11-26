/**
 * Settings files that exist but cannot be read: graft must never replace one
 * with only the value being set (losing every other setting in it), must read
 * one written with a byte order mark, and must say when it ignores one.
 */
import "./isolate.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildConfigPath,
  ensureDefaultBuildConfig,
  globalSettingsPath,
  missingBuildConfigPath,
  patchBuildConfig,
  patchGlobalSettings,
  readBuildConfig,
  readGlobalSettings,
  readSettingsJson,
  resolveDeepStaleThreshold,
  settingsWarnings,
  UnreadableSettingsError,
} from "../src/util/state.js";
import { settingsProfileStore } from "../src/context/profile-store.js";
import { formatConfigList } from "../src/config-cli.js";

const BOM = "\uFEFF";

function repo(): string {
  return mkdtempSync(join(tmpdir(), "graft-settings-"));
}

function writeRepoConfig(d: string, text: string): string {
  const p = buildConfigPath(d);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, text);
  return p;
}

test("a repo config with a byte order mark is read", () => {
  const d = repo();
  writeRepoConfig(d, `${BOM}{ "deepStaleThreshold": 1, "autoDeep": true }`);
  assert.equal(readBuildConfig(d)?.deepStaleThreshold, 1);
  assert.deepEqual(resolveDeepStaleThreshold(d, repo()), { value: 1, source: "repo" });
  assert.deepEqual(settingsWarnings(d, repo()), []);
});

test("patching a repo config with a byte order mark keeps its other settings", () => {
  const d = repo();
  const p = writeRepoConfig(d, `${BOM}{ "excludeDirs": ["themes"], "autoDeep": true }`);
  patchBuildConfig(d, { deepStaleThreshold: 1 });
  const after = JSON.parse(readFileSync(p, "utf8"));
  assert.deepEqual(after, { excludeDirs: ["themes"], autoDeep: true, deepStaleThreshold: 1 });
  assert.notEqual(readFileSync(p, "utf8").charCodeAt(0), 0xfeff, "written back without the mark");
});

test("an unreadable repo config is not replaced by a patch", () => {
  const d = repo();
  const broken = '{ "excludeDirs": ["themes"], "autoDeep": true, }';
  const p = writeRepoConfig(d, broken);
  assert.throws(() => patchBuildConfig(d, { deepStaleThreshold: 1 }), (e: unknown) => {
    assert.ok(e instanceof UnreadableSettingsError);
    assert.equal(e.path, p);
    assert.match(e.message, /cannot be read .*not valid JSON.*was not changed/);
    return true;
  });
  assert.equal(readFileSync(p, "utf8"), broken, "left exactly as it was");
});

test("a repo config that is not a JSON object is not replaced", () => {
  const d = repo();
  const p = writeRepoConfig(d, "[1, 2]");
  assert.throws(() => patchBuildConfig(d, { autoDeep: true }), /not a JSON object/);
  assert.equal(readFileSync(p, "utf8"), "[1, 2]");
});

test("init's scaffold leaves an unreadable repo config alone", () => {
  const d = repo();
  const broken = '{ "deepStaleThreshold": 1 ';
  const p = writeRepoConfig(d, broken);
  assert.throws(() => ensureDefaultBuildConfig(d), UnreadableSettingsError);
  assert.equal(readFileSync(p, "utf8"), broken);
  assert.equal(missingBuildConfigPath(d), null, "--dry-run does not promise a write either");
});

test("init's scaffold tops up a config with a byte order mark without losing its values", () => {
  const d = repo();
  const p = writeRepoConfig(d, `${BOM}{ "deepStaleThreshold": 1 }`);
  assert.equal(ensureDefaultBuildConfig(d), p);
  const after = JSON.parse(readFileSync(p, "utf8"));
  assert.equal(after.deepStaleThreshold, 1);
  assert.deepEqual(after.excludeDirs, []);
});

test("an unreadable global settings file is not replaced, and is warned about", () => {
  const d = repo();
  const home = repo();
  const p = globalSettingsPath(home);
  mkdirSync(join(home, ".graft"), { recursive: true });
  const broken = '{ "profileStore": "D:\\graft-maps" ';
  writeFileSync(p, broken);
  assert.throws(() => patchGlobalSettings({ deepStaleThreshold: 5 }, home), UnreadableSettingsError);
  assert.equal(readFileSync(p, "utf8"), broken);
  const warnings = settingsWarnings(d, home);
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes(p));
  assert.match(warnings[0], /cannot be read .*ignored/);
});

test("global settings with a byte order mark are read and patched", () => {
  const home = repo();
  const p = globalSettingsPath(home);
  mkdirSync(join(home, ".graft"), { recursive: true });
  writeFileSync(p, `${BOM}{ "profileStore": "/elsewhere/maps" }`);
  assert.equal(readGlobalSettings(home)?.profileStore, "/elsewhere/maps");
  assert.ok(settingsProfileStore(home), "the profile store folder is still found");
  patchGlobalSettings({ autoDeep: true }, home);
  assert.deepEqual(JSON.parse(readFileSync(p, "utf8")), { profileStore: "/elsewhere/maps", autoDeep: true });
});

test("readSettingsJson: null for a missing file", () => {
  assert.equal(readSettingsJson(join(repo(), "nope.json")), null);
});

test("graft config list warns about an unreadable repo config", () => {
  const d = repo();
  const p = writeRepoConfig(d, "{ not json");
  const out = formatConfigList(d, repo());
  assert.ok(out.includes(`⚠ ${p} cannot be read`), out);
});
