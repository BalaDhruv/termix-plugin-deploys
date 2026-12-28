import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { describe, it } from "node:test";
import { loadConfig } from "../src/config.js";
import { createRuns } from "../src/runs.js";
import { makeFixture, until } from "./helpers.js";

const source = { branch: "main", commit: "abc", dirty: false };
const input = (targetId, id = randomUUID()) => ({
  id,
  projectId: "fake",
  targetId,
  user: "bala",
  source,
});

async function setup(t, options = {}) {
  const fixture = await makeFixture(t);
  const config = await loadConfig(fixture.file);
  const runs = await createRuns({
    dataDir: fixture.dataDir,
    config,
    stopGraceMs: 500,
    ...options,
  });
  fixture.beforeCleanup.push(async () => {
    for (const run of runs.list())
      if (run.status === "running") await runs.stop(run.id);
  });
  const finished = (id) =>
    until(() =>
      runs.list().find((run) => run.id === id && run.status !== "running"),
    );
  return { ...fixture, config, runs, finished };
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("runs", { concurrency: true }, () => {
  it("records a success with its log", async (t) => {
    const { runs, finished } = await setup(t);
    const { id } = await runs.start(input("ok"));
    const run = await finished(id);
    assert.equal(run.status, "success");
    assert.equal(run.exitCode, 0);
    assert.ok(run.finishedAt >= run.startedAt);
    const log = await runs.readLog(id, 0, 65536);
    assert.equal(log.data.trim().split("\n").length, 20);
    assert.equal(log.done, true);
  });

  it("records a failure with its exit code and stderr", async (t) => {
    const { runs, finished } = await setup(t);
    const { id } = await runs.start(input("fail"));
    const run = await finished(id);
    assert.equal(run.status, "failed");
    assert.equal(run.exitCode, 3);
    assert.match((await runs.readLog(id, 0, 65536)).data, /about to fail/);
  });

  it("records a script that cannot start as failed", async (t) => {
    const { runs, config, finished } = await setup(t);
    config.projects[0].targets[0].command = ["./missing.sh"];
    const { id } = await runs.start(input("ok"));
    assert.equal((await finished(id)).status, "failed");
  });

  it("allows one deploy per project", async (t) => {
    const { runs } = await setup(t);
    const results = await Promise.allSettled([
      runs.start(input("slow")),
      runs.start(input("slow")),
    ]);
    assert.deepEqual(results.map((r) => r.status).toSorted(), [
      "fulfilled",
      "rejected",
    ]);
    assert.equal(
      results.find((r) => r.status === "rejected").reason.code,
      "busy",
    );
    assert.equal(runs.list().length, 1);
  });

  it("starts once when the same id is sent twice", async (t) => {
    const { runs } = await setup(t);
    const request = input("slow");
    const [a, b] = await Promise.all([
      runs.start(request),
      runs.start(request),
    ]);
    assert.equal(a.id, b.id);
    assert.equal(runs.list().length, 1);
  });

  it("refuses unknown targets and ids that are not UUIDs", async (t) => {
    const { runs } = await setup(t);
    await assert.rejects(() => runs.start(input("nope")), {
      code: "not_found",
    });
    await assert.rejects(() => runs.start(input("ok", "../../etc")), {
      code: "bad_request",
    });
  });

  it("stops the script and its children", async (t) => {
    const { runs } = await setup(t);
    const { id } = await runs.start(input("slow"));
    const pid = await until(
      async () =>
        /child (\d+)/.exec((await runs.readLog(id, 0, 65536)).data)?.[1],
    );
    const run = await runs.stop(id);
    assert.equal(run.status, "stopped");
    await until(() => !alive(Number(pid)));
  });

  it("marks a run left over from a restart as interrupted", async (t) => {
    const { dataDir, config } = await setup(t);
    const id = randomUUID();
    const dir = path.join(dataDir, "runs", id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "log.txt"), "partial\n");
    await writeFile(
      path.join(dir, "meta.json"),
      JSON.stringify({
        id,
        projectId: "fake",
        targetId: "ok",
        status: "running",
        exitCode: null,
        startedAt: "2026-01-01T00:00:00.000Z",
        finishedAt: null,
      }),
    );
    const again = await createRuns({ dataDir, config });
    assert.equal(
      again.list().find((run) => run.id === id).status,
      "interrupted",
    );
    assert.equal(
      JSON.parse(await readFile(path.join(dir, "meta.json"), "utf8")).status,
      "interrupted",
    );
  });

  it("keeps only the newest finished runs", async (t) => {
    const { runs, dataDir, finished } = await setup(t, { keep: 2 });
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const { id } = await runs.start(input("fail"));
      ids.push(id);
      await finished(id);
    }
    await until(
      async () => (await readdir(path.join(dataDir, "runs"))).length === 2,
    );
    assert.deepEqual(
      runs
        .list()
        .map((run) => run.id)
        .toSorted(),
      ids.slice(1).toSorted(),
    );
  });

  it("hides a secret even when the other stream interrupts it", async (t) => {
    const { runs, finished } = await setup(t);
    const { id } = await runs.start(input("mixed"));
    await finished(id);
    const { data } = await runs.readLog(id, 0, 65536);
    assert.deepEqual(data.trim().split("\n").toSorted(), [
      "[hidden]",
      "other stream",
    ]);
  });

  it("survives a result that cannot be saved, and frees the project", async (t) => {
    const { runs, dataDir, finished } = await setup(t);
    t.mock.method(console, "error", () => {});
    const { id } = await runs.start(input("ok"));
    // The folder disappears, as if the disk had failed.
    await rm(path.join(dataDir, "runs", id), { recursive: true });
    const run = await finished(id);
    assert.equal(run.exitCode, 0);
    assert.equal((await runs.start(input("fail"))).status, "running");
  });

  it("survives a log that cannot be written", async (t) => {
    const { runs, finished } = await setup(t);
    t.mock.method(console, "error", () => {});
    const id = randomUUID();
    const open = fs.createWriteStream;
    t.mock.method(fs, "createWriteStream", (file, options) => {
      const stream = open(file, options);
      if (String(file).includes(id))
        setTimeout(() => stream.destroy(new Error("ENOSPC")), 300);
      return stream;
    });
    // Makes the replacement visible to modules that imported the function by name.
    syncBuiltinESMExports();
    await runs.start(input("ok", id));
    assert.equal((await finished(id)).exitCode, 0);
  });

  it("starts up even when an old run cannot be updated", async (t) => {
    const { dataDir, config } = await setup(t);
    t.mock.method(console, "error", () => {});
    const id = randomUUID();
    const dir = path.join(dataDir, "runs", id);
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, "meta.json"),
      JSON.stringify({
        id,
        projectId: "fake",
        targetId: "ok",
        status: "running",
        startedAt: "2026-01-01",
      }),
    );
    await chmod(dir, 0o500);
    try {
      const again = await createRuns({ dataDir, config });
      assert.equal(
        again.list().find((run) => run.id === id).status,
        "interrupted",
      );
    } finally {
      await chmod(dir, 0o700);
    }
  });

  it("never writes a secret to the log", async (t) => {
    const { runs, dataDir, finished } = await setup(t);
    const { id } = await runs.start(input("secret"));
    await finished(id);
    assert.equal(
      await readFile(path.join(dataDir, "runs", id, "log.txt"), "utf8"),
      "the secret is [hidden]\n",
    );
  });
});
