import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { loadConfig } from "../src/config.js";
import { makeFixture } from "./helpers.js";

test("loads a valid file", async (t) => {
  const { file, dir } = await makeFixture(t);
  const config = await loadConfig(file);
  assert.equal(config.projects[0].dir, dir);
  assert.equal(config.projects[0].targets.length, 6);
});

const bad = {
  "duplicate project id": [
    (raw) => raw.projects.push(raw.projects[0]),
    /fake.*duplicate/i,
  ],
  "duplicate target id": [
    (raw) => raw.projects[0].targets.push(raw.projects[0].targets[0]),
    /ok.*duplicate/i,
  ],
  "relative dir": [(raw) => (raw.projects[0].dir = "x/y"), /dir/],
  "empty command": [
    (raw) => (raw.projects[0].targets[0].command = []),
    /command/,
  ],
  "missing production": [
    (raw) => delete raw.projects[0].targets[0].production,
    /production/,
  ],
};
for (const [name, [change, message]] of Object.entries(bad)) {
  test(`rejects a ${name}`, async (t) => {
    const { root, raw } = await makeFixture(t);
    change(raw);
    const file = path.join(root, "bad.json");
    await writeFile(file, JSON.stringify(raw));
    await assert.rejects(async () => loadConfig(file), message);
  });
}
