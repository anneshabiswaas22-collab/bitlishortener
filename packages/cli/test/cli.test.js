import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const executable = fileURLToPath(new URL("../dist/index.js", import.meta.url));

function runCli(...args) {
  const configDirectory = mkdtempSync(join(tmpdir(), "dub-cli-test-"));

  try {
    return spawnSync(process.execPath, [executable, ...args], {
      encoding: "utf8",
      env: { ...process.env, XDG_CONFIG_HOME: configDirectory },
      timeout: 15_000,
    });
  } finally {
    rmSync(configDirectory, { recursive: true, force: true });
  }
}

test("prints help and the locally installed version", () => {
  const help = runCli("--help");
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /Usage: dub/);
  for (const command of ["login", "config", "domains", "shorten", "links"]) {
    assert.match(help.stdout, new RegExp(`^  ${command}\\b`, "m"));
  }

  const { version } = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  const result = runCli("--version");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), version);
});

test("asks for authentication when starting commands without credentials", () => {
  for (const args of [
    ["config"],
    ["domains"],
    ["links", "--search", "example", "--limit", "10"],
    ["shorten", "https://example.com", "example"],
  ]) {
    const result = runCli(...args);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Please run `dub login`/);
  }
});

test("requires a value for search and validates the API page-size limit", () => {
  for (const value of ["0", "101", "-1", "5foo", "2.5"]) {
    const result = runCli("links", "--limit", value);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Use an integer between 1 and 100\./);
  }

  for (const option of ["--search", "--limit"]) {
    const result = runCli("links", option);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /argument missing/);
  }
});
