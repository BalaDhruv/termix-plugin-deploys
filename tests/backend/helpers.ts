import http from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import express, { type Router } from "express";
import {
  createMockCtx,
  createTestDb,
  type MockPluginContext,
} from "@termix-ssh/plugin-sdk/testing";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import manifestJson from "../../manifest.json";
import { activate } from "../../src/backend/index.js";
import type { Deploy } from "../../src/shared.js";

const pluginDir = fileURLToPath(new URL("../..", import.meta.url));
const manifest = manifestJson as unknown as PluginManifest;
export const TOKEN = "runner-token-that-must-stay-private";
export const source = { branch: "main", commit: "abc1234", dirty: false };
export const fingerprint = "f".repeat(64);

/** Stands in for the runner container, with the same routes and answers. */
export function fakeRunner() {
  const runner = {
    runs: [] as Deploy[],
    online: true,
    loseStartReply: false,
    badToken: false,
    refuse: null as null | { status: number; code: string },
    calls: [] as { method: string; path: string; body: any; init: any }[],
    fetch: async (url: string, init: any = {}) => {
      const { pathname, search } = new URL(url);
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(init.body) : undefined;
      runner.calls.push({ method, path: pathname + search, body, init });
      if (!runner.online) throw new Error(`connect ECONNREFUSED ${TOKEN}`);
      const json = (status: number, value: unknown) =>
        new Response(JSON.stringify(value), { status });
      if (runner.badToken) {
        return json(401, { code: "unauthorized", error: "no" });
      }
      if (pathname === "/health") return json(200, { ok: true });
      if (pathname === "/projects") {
        return json(200, {
          projects: [
            {
              id: "fake",
              name: "Fake",
              targets: [
                { id: "ok", name: "ok", production: false },
                { id: "prod", name: "prod", production: true },
              ],
            },
          ],
        });
      }
      if (pathname.endsWith("/source"))
        return json(200, { ...source, fingerprint });
      if (pathname.endsWith("/log")) {
        return json(200, { data: "hello\n", next: 6, done: true });
      }
      if (method === "POST" && runner.refuse) {
        const { status, code } = runner.refuse;
        return json(status, { code, error: `runner says ${code}` });
      }
      if (pathname.endsWith("/stop")) {
        const run = runner.runs.find((r) => pathname.includes(r.id))!;
        Object.assign(run, { status: "stopped", finishedAt: "2026-02-01" });
        return json(200, { run });
      }
      if (method === "POST") {
        const { expected: _e, confirmProduction: _c, ...rest } = body;
        const run = {
          ...rest,
          ...source,
          production: body.targetId === "prod",
          status: "running",
          exitCode: null,
          startedAt: new Date().toISOString(),
          finishedAt: null,
        } as Deploy;
        runner.runs.push(run);
        if (runner.loseStartReply) throw new Error("socket hang up");
        return json(201, { run });
      }
      return json(200, { runs: runner.runs });
    },
  };
  return runner;
}

export async function startPlugin(permissions = ["deploys.use"]) {
  const db = await createTestDb(pluginDir);
  db.sqlite
    .prepare("INSERT INTO users (id, username) VALUES (?, ?)")
    .run("user-1", "bala");
  const runner = fakeRunner();
  let router: Router | null = null;
  const mock: MockPluginContext = createMockCtx({
    pluginId: manifest.id,
    manifest,
    sandbox: true,
    capabilities: manifest.capabilities,
    db: db.database,
    router: () => (router = express.Router()),
    permissions,
    accounts: [{ id: "user-1", username: "bala" }],
    settings: { runnerUrl: "http://deploy-runner:8090", runnerToken: TOKEN },
    fetch: runner.fetch,
  });
  await activate(mock.ctx);

  const state = { apiKeyId: undefined as string | undefined };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    mock.setActor("user-1");
    (req as any).apiKeyId = state.apiKeyId;
    next();
  });
  app.use((req, res, next) => router!(req, res, next));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;

  return {
    ...mock,
    db,
    runner,
    state,
    async request(method: string, path: string, body?: unknown) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: body ? { "content-type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await response.text();
      return { status: response.status, text, body: JSON.parse(text) };
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}
