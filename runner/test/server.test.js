import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { loadConfig } from "../src/config.js";
import { createRuns } from "../src/runs.js";
import { createServer } from "../src/server.js";
import { readSource } from "../src/source.js";
import { git, makeFixture, until } from "./helpers.js";

const token = "t".repeat(64);

async function setup(t, { seed } = {}) {
  const fixture = await makeFixture(t);
  if (seed) await seed(fixture);
  const config = await loadConfig(fixture.file);
  const runs = await createRuns({
    dataDir: fixture.dataDir,
    config,
    stopGraceMs: 500,
  });
  const server = createServer({ config, runs, token });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  fixture.beforeCleanup.push(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    for (const run of runs.list())
      if (run.status === "running") await runs.stop(run.id);
  });
  const call = async (method, url, body, auth = `Bearer ${token}`) => {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}${url}`,
      {
        method,
        headers: {
          ...(auth && { authorization: auth }),
          "content-type": "application/json",
        },
        body: typeof body === "string" ? body : body && JSON.stringify(body),
      },
    );
    return { status: response.status, body: await response.json() };
  };
  const { branch: _branch, ...expected } = await readSource(fixture.dir);
  const request = (targetId, extra = {}) => ({
    id: randomUUID(),
    projectId: "fake",
    targetId,
    user: "bala",
    expected,
    confirmProduction: false,
    ...extra,
  });
  return { ...fixture, runs, call, request };
}

describe("server", { concurrency: true }, () => {
  it("needs the token everywhere except /health", async (t) => {
    const { call } = await setup(t);
    assert.deepEqual(await call("GET", "/health", undefined, ""), {
      status: 200,
      body: { ok: true },
    });
    const id = randomUUID();
    const routes = [
      ["GET", "/projects"],
      ["GET", "/projects/fake/source"],
      ["GET", "/runs"],
      ["POST", "/runs"],
      ["GET", `/runs/${id}/log`],
      ["POST", `/runs/${id}/stop`],
      ["GET", "/other"],
    ];
    for (const [method, url] of routes) {
      for (const auth of [
        "",
        "Bearer wrong",
        `Bearer ${"x".repeat(64)}`,
        token,
      ]) {
        const { status, body } = await call(method, url, undefined, auth);
        assert.equal(
          status,
          401,
          `${method} ${url} with "${auth.slice(0, 12)}"`,
        );
        assert.equal(body.code, "unauthorized");
      }
    }
  });

  it("lists projects without paths or commands", async (t) => {
    const { call } = await setup(t);
    const { body } = await call("GET", "/projects");
    assert.deepEqual(Object.keys(body.projects[0]).toSorted(), [
      "id",
      "name",
      "targets",
    ]);
    assert.deepEqual(body.projects[0].targets.at(-1), {
      id: "prod-ok",
      name: "prod-ok",
      production: true,
    });
  });

  it("shows the source of a project", async (t) => {
    const { call, dir } = await setup(t);
    const { body } = await call("GET", "/projects/fake/source");
    assert.deepEqual(body, await readSource(dir));
    assert.equal((await call("GET", "/projects/nope/source")).status, 404);
  });

  it("starts a listed target and ignores a command in the request", async (t) => {
    const { call, request, runs } = await setup(t);
    const { status, body } = await call(
      "POST",
      "/runs",
      request("fail", { command: ["touch", "/tmp/nope"] }),
    );
    assert.equal(status, 201);
    assert.equal(body.run.user, "bala");
    await until(() => runs.list()[0].status !== "running");
    assert.match(
      (await call("GET", `/runs/${body.run.id}/log?offset=0`)).body.data,
      /about to fail/,
    );
    assert.equal((await call("GET", "/runs")).body.runs[0].exitCode, 3);
  });

  it("refuses unknown targets", async (t) => {
    const { call, request } = await setup(t);
    assert.equal((await call("POST", "/runs", request("nope"))).status, 404);
    assert.equal(
      (await call("POST", "/runs", request("ok", { projectId: "nope" })))
        .status,
      404,
    );
  });

  it("needs confirmation for production", async (t) => {
    const { call, request, runs } = await setup(t);
    for (const confirmProduction of [false, undefined, "true"]) {
      const { status, body } = await call(
        "POST",
        "/runs",
        request("prod-ok", { confirmProduction }),
      );
      assert.deepEqual([status, body.code], [409, "confirm_required"]);
    }
    assert.equal(runs.list().length, 0);
    assert.equal(
      (
        await call(
          "POST",
          "/runs",
          request("prod-ok", { confirmProduction: true }),
        )
      ).status,
      201,
    );
  });

  it("refuses when the code changed after it was shown", async (t) => {
    const { call, request, runs, dir } = await setup(t);
    const before = request("ok");
    await writeFile(path.join(dir, "new.txt"), "x");
    assert.equal(
      (await call("POST", "/runs", before)).body.code,
      "source_changed",
    );
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "second");
    assert.equal(
      (await call("POST", "/runs", before)).body.code,
      "source_changed",
    );
    assert.equal(
      (await call("POST", "/runs", { ...before, expected: undefined })).status,
      400,
    );
    assert.equal(runs.list().length, 0);
  });

  it("refuses when already changed files changed again", async (t) => {
    const { call, request, runs, dir } = await setup(t);
    await writeFile(path.join(dir, "new.txt"), "shown");
    const { branch: _branch, ...expected } = await readSource(dir);
    await writeFile(path.join(dir, "new.txt"), "never shown");
    const answer = await call(
      "POST",
      "/runs",
      request("prod-ok", { expected, confirmProduction: true }),
    );
    assert.deepEqual(
      [answer.status, answer.body.code],
      [409, "source_changed"],
    );
    assert.equal(
      (
        await call(
          "POST",
          "/runs",
          request("ok", { expected: { ...expected, fingerprint: undefined } }),
        )
      ).status,
      400,
    );
    assert.equal(runs.list().length, 0);
  });

  it("says busy while a deploy runs, and stops it", async (t) => {
    const { call, request } = await setup(t);
    const { body } = await call("POST", "/runs", request("slow"));
    const second = await call("POST", "/runs", request("ok"));
    assert.deepEqual([second.status, second.body.code], [409, "busy"]);
    assert.equal(
      (await call("POST", `/runs/${body.run.id}/stop`)).body.run.status,
      "stopped",
    );
    assert.equal(
      (await call("POST", `/runs/${randomUUID()}/stop`)).status,
      404,
    );
  });

  it("serves a big log in whole-character pieces", async (t) => {
    const id = randomUUID();
    let file;
    const { call } = await setup(t, {
      seed: async ({ dataDir }) => {
        const folder = path.join(dataDir, "runs", id);
        await mkdir(folder, { recursive: true });
        file = path.join(folder, "log.txt");
        await writeFile(file, `a${"✓".repeat(200_000)}`);
        await writeFile(
          path.join(folder, "meta.json"),
          JSON.stringify({
            id,
            projectId: "fake",
            targetId: "ok",
            status: "success",
            exitCode: 0,
            startedAt: "2026-01-01",
            finishedAt: "2026-01-01",
          }),
        );
      },
    });
    let offset = 0;
    let text = "";
    let requests = 0;
    for (let done = false; !done; requests++) {
      const { body } = await call("GET", `/runs/${id}/log?offset=${offset}`);
      assert.ok(!body.data.includes("\uFFFD"));
      text += body.data;
      offset = body.next;
      done = body.done;
      assert.equal(done, offset === 600_001);
    }
    assert.equal(requests, 3);
    assert.equal(text, await readFile(file, "utf8"));
    for (const bad of ["-1", "x", "1.5"])
      assert.equal(
        (await call("GET", `/runs/${id}/log?offset=${bad}`)).status,
        400,
      );
  });

  it("names a missing env file and starts nothing", async (t) => {
    const { call, request, runs, root } = await setup(t);
    await rm(path.join(root, "fake.env"));
    const { status, body } = await call("POST", "/runs", request("ok"));
    assert.deepEqual([status, body.code], [409, "not_ready"]);
    assert.match(body.error, /fake\.env/);
    assert.ok(!body.error.includes(root));
    assert.equal(runs.list().length, 0);
  });

  it("refuses bad and oversized bodies", async (t) => {
    const { call } = await setup(t);
    assert.equal((await call("POST", "/runs", "not json")).status, 400);
    assert.equal((await call("POST", "/runs", "null")).status, 400);
    assert.equal(
      (
        await call(
          "POST",
          "/runs",
          JSON.stringify({ user: "x".repeat(20_000) }),
        )
      ).status,
      400,
    );
  });
});
