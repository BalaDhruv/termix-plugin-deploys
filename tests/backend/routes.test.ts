import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fingerprint, source, startPlugin, TOKEN } from "./helpers.js";

type Plugin = Awaited<ReturnType<typeof startPlugin>>;
let plugin: Plugin;
beforeEach(async () => {
  plugin = await startPlugin();
});
afterEach(async () => {
  await plugin.close();
});

const expected = {
  commit: source.commit,
  dirty: source.dirty,
  fingerprint,
};
const start = (extra = {}) =>
  plugin.request("POST", "/deploys", {
    projectId: "fake",
    targetId: "ok",
    expected,
    confirmProduction: false,
    ...extra,
  });
const list = async () => (await plugin.request("GET", "/deploys")).body;
/** Moves a saved deploy back in time, as if it had started earlier. */
const age = (seconds: number) =>
  plugin.db.sqlite
    .prepare("UPDATE p_deploys_deploys SET started_at = ?")
    .run(new Date(Date.now() - seconds * 1000).toISOString());

describe("access", () => {
  it("refuses every route without the permission", async () => {
    await plugin.close();
    plugin = await startPlugin([]);
    for (const [method, path] of [
      ["GET", "/projects"],
      ["GET", "/projects/fake/source"],
      ["GET", "/deploys"],
      ["POST", "/deploys"],
      ["GET", "/deploys/x/log"],
      ["POST", "/deploys/x/stop"],
    ]) {
      const { status } = await plugin.request(method, path);
      expect([method, path, status]).toEqual([method, path, 403]);
    }
    expect(plugin.runner.calls).toEqual([]);
  });

  it("does not let API keys start or stop a deploy", async () => {
    plugin.state.apiKeyId = "key-1";
    expect((await start()).status).toBe(403);
    expect((await plugin.request("POST", "/deploys/x/stop")).status).toBe(403);
    expect(plugin.runner.calls).toEqual([]);
  });
});

describe("runner calls", () => {
  it("sends the token and may only reach the runner's host", async () => {
    await plugin.request("GET", "/projects");
    const { init } = plugin.runner.calls[0];
    expect(init.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(init.allowPrivateHosts).toEqual(["deploy-runner"]);
  });

  it("asks for the setting when there is no token", async () => {
    await plugin.ctx.settings.set("runnerToken", "");
    const { status, body } = await plugin.request("GET", "/projects");
    expect([status, body.code]).toEqual([503, "not_configured"]);
  });

  it("says why the list cannot reach the runner", async () => {
    plugin.runner.badToken = true;
    expect(await list()).toMatchObject({
      runnerOnline: false,
      runnerError: "bad_token",
    });
    plugin.runner.badToken = false;
    plugin.runner.online = false;
    expect(await list()).toMatchObject({
      runnerOnline: false,
      runnerError: "offline",
    });
  });

  it("never shows the token", async () => {
    plugin.runner.online = false;
    for (const answer of [
      await plugin.request("GET", "/projects"),
      await plugin.request("GET", "/deploys"),
      await start(),
    ]) {
      expect(answer.text).not.toContain(TOKEN);
    }
  });

  it("escapes ids in runner paths", async () => {
    await plugin.request("GET", "/deploys/..%2F..%2Fprojects/log");
    expect(plugin.runner.calls[0].path).toBe(
      "/runs/..%2F..%2Fprojects/log?offset=0",
    );
  });
});

describe("starting", () => {
  it("saves who started it, whatever the browser says", async () => {
    const { status, body } = await start({ user: "someone-else", id: "mine" });
    expect(status).toBe(201);
    expect(body.deploy).toMatchObject({ user: "bala", status: "running" });
    expect(plugin.runner.runs[0].user).toBe("bala");
    expect(body.deploy.id).not.toBe("mine");
    expect(await list()).toEqual({
      runnerOnline: true,
      deploys: [expect.objectContaining({ id: body.deploy.id, ...source })],
    });
  });

  it.each(["confirm_required", "source_changed", "busy", "not_ready"])(
    "passes on %s and leaves no entry",
    async (code) => {
      plugin.runner.refuse = { status: 409, code };
      const { status, body } = await start();
      expect([status, body.code]).toEqual([409, code]);
      expect((await list()).deploys).toEqual([]);
    },
  );

  it("passes the confirmation on only when it is true", async () => {
    await start({ targetId: "prod", confirmProduction: true });
    await start({ targetId: "prod", confirmProduction: "yes" });
    const posts = plugin.runner.calls.filter((c) => c.method === "POST");
    expect(posts.map((c) => c.body.confirmProduction)).toEqual([true, false]);
  });

  it("sends the runner exactly what the person saw", async () => {
    await start();
    const post = plugin.runner.calls.find((c) => c.method === "POST")!;
    expect(post.body.expected).toEqual(expected);
  });

  it("refuses incomplete requests", async () => {
    expect((await start({ projectId: 5 })).status).toBe(400);
    expect((await start({ expected: null })).status).toBe(400);
    const { fingerprint: _f, ...partial } = expected;
    expect((await start({ expected: partial })).status).toBe(400);
  });

  it("leaves no entry when the runner is down", async () => {
    plugin.runner.online = false;
    const { status, body } = await start();
    expect([status, body.code]).toEqual([503, "offline"]);
    expect((await list()).deploys).toEqual([]);
  });

  it("finds the real result when the start reply is lost", async () => {
    plugin.runner.loseStartReply = true;
    const answer = await start();
    expect([answer.status, answer.body.code]).toEqual([503, "start_unknown"]);
    expect((await list()).deploys[0].status).toBe("running");
    Object.assign(plugin.runner.runs[0], {
      status: "failed",
      exitCode: 3,
      finishedAt: "2026-02-01",
    });
    const { deploys } = await list();
    expect(deploys).toHaveLength(1);
    expect(deploys[0]).toMatchObject({
      branch: "main",
      status: "failed",
      exitCode: 3,
      finishedAt: "2026-02-01",
    });
  });
});

describe("history", () => {
  it("still shows when the runner is down, and changes nothing", async () => {
    await start();
    age(3600);
    plugin.runner.online = false;
    const { deploys, runnerOnline } = await list();
    expect(runnerOnline).toBe(false);
    expect(deploys[0].status).toBe("running");
  });

  it("marks a deploy the runner does not know as interrupted, after a minute", async () => {
    await start();
    plugin.runner.runs = [];
    expect((await list()).deploys[0].status).toBe("running");
    age(61);
    expect((await list()).deploys[0]).toMatchObject({
      status: "interrupted",
      finishedAt: expect.any(String),
    });
  });

  it("keeps the newest 100 finished deploys per project", async () => {
    const insert = plugin.db.sqlite.prepare(
      `INSERT INTO p_deploys_deploys (run_id, project_id, target_id, production, user, branch, "commit", dirty, status, started_at)
       VALUES (?, ?, 'ok', 0, 'bala', 'main', 'abc', 0, ?, ?)`,
    );
    const at = (n: number) =>
      new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
    for (let n = 0; n < 101; n++)
      insert.run(`run-${n}`, "fake", "success", at(n));
    insert.run("other", "other-project", "success", at(0));
    const { body } = await start();
    const ids = (await list()).deploys.map((d: { id: string }) => d.id);
    expect(ids).toHaveLength(102);
    expect(ids[0]).toBe(body.deploy.id);
    expect(ids).toContain("other");
    expect(ids).not.toContain("run-0");
  });

  it("stops a deploy and shows it at once", async () => {
    const { body } = await start();
    const stopped = await plugin.request(
      "POST",
      `/deploys/${body.deploy.id}/stop`,
    );
    expect(stopped.body.deploy.status).toBe("stopped");
    plugin.runner.online = false;
    expect((await list()).deploys[0].status).toBe("stopped");
  });

  it("passes the log through", async () => {
    const { body } = await plugin.request("GET", "/deploys/x/log?offset=12");
    expect(body).toEqual({ data: "hello\n", next: 6, done: true });
    expect(plugin.runner.calls[0].path).toBe("/runs/x/log?offset=12");
  });
});
