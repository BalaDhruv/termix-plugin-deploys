import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { loadConfig } from "../src/config.js";

test("the example targets file is valid and marks live as production", async () => {
  const { projects } = await loadConfig(
    path.join(import.meta.dirname, "../targets.example.json"),
  );
  assert.deepEqual(
    projects[0].targets.map(({ id, production }) => [id, production]),
    [
      ["staging", false],
      ["live", true],
    ],
  );
});
