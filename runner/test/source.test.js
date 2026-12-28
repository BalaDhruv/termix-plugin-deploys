import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { readSource } from "../src/source.js";
import { git, makeFixture } from "./helpers.js";

test("reports branch, commit and uncommitted changes", async (t) => {
  const { dir } = await makeFixture(t);
  const commit = git(dir, "rev-parse", "HEAD");
  const read = async () => {
    const { fingerprint, ...rest } = await readSource(dir);
    assert.match(fingerprint, /^[0-9a-f]{64}$/);
    return rest;
  };
  assert.deepEqual(await read(), { branch: "main", commit, dirty: false });
  await writeFile(path.join(dir, "new.txt"), "x");
  assert.deepEqual(await read(), { branch: "main", commit, dirty: true });
});

test("the fingerprint follows the content of uncommitted files", async (t) => {
  const { dir } = await makeFixture(t);
  const print = async () => (await readSource(dir)).fingerprint;
  const seen = [await print()];
  assert.equal(await print(), seen[0]);
  const script = path.join(dir, "deploy.sh");
  const original = await readFile(script, "utf8");
  // Same list of changed files each time; only their content differs.
  await writeFile(script, `${original}# v2\n`);
  seen.push(await print());
  await writeFile(script, `${original}# v3\n`);
  seen.push(await print());
  await writeFile(path.join(dir, "new.txt"), "a");
  seen.push(await print());
  await writeFile(path.join(dir, "new.txt"), "b");
  seen.push(await print());
  git(dir, "add", "new.txt");
  await writeFile(path.join(dir, "new.txt"), "c");
  seen.push(await print());
  assert.equal(new Set(seen).size, 6);
});
