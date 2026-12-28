import { vi } from "vitest";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "@termix-ssh/plugin-sdk/testing";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import * as plugin from "../../src/frontend/index";
import type { Deploy, LogChunk } from "../../src/shared";
import manifestJson from "../../manifest.json";
import locales from "../../locales/en.json";

export { locales };
export const manifest = manifestJson as unknown as PluginManifest;

export const deploy = (extra: Partial<Deploy> = {}): Deploy => ({
  id: "run-1",
  projectId: "fake",
  targetId: "ok",
  production: false,
  user: "bala",
  branch: "main",
  commit: "abc1234def5678",
  dirty: false,
  status: "success",
  exitCode: 0,
  startedAt: "2026-01-01T10:00:00.000Z",
  finishedAt: "2026-01-01T10:06:42.000Z",
  ...extra,
});

export const refusal = (code: string, status = 409) =>
  Object.assign(new Error(code), {
    response: { status, data: { code, error: `runner says ${code}` } },
  });

/** Answers the plugin's own routes. Change its fields to change the answers. */
export function fakeApi() {
  const api = {
    deploys: [] as Deploy[],
    runnerOnline: true,
    runnerError: undefined as string | undefined,
    source: {
      branch: "main",
      commit: "abc1234def5678",
      dirty: false,
      fingerprint: "f1",
    },
    logs: [] as (LogChunk | Error)[],
    get: vi.fn(async (url: string): Promise<{ data: any }> => {
      if (url === "/deploys") {
        const { deploys, runnerOnline, runnerError } = api;
        return { data: { deploys, runnerOnline, runnerError } };
      }
      if (url === "/projects") {
        return {
          data: {
            projects: [
              {
                id: "fake",
                name: "Fake project",
                targets: [
                  { id: "ok", name: "ok", production: false },
                  { id: "web", name: "web", production: true },
                ],
              },
            ],
          },
        };
      }
      if (url.endsWith("/source")) return { data: { ...api.source } };
      const next = api.logs.shift();
      if (next instanceof Error) throw next;
      return { data: next ?? { data: "", next: 0, done: true } };
    }),
    post: vi.fn(
      async (_url: string, _body?: unknown): Promise<{ data: any }> => ({
        data: { deploy: deploy({ status: "running", finishedAt: null }) },
      }),
    ),
  };
  return api;
}

let rendered: RenderedPluginApp | null = null;

export async function open(api = fakeApi()) {
  rendered = await renderWithApp(plugin, {
    manifest,
    locales,
    api: api as never,
  });
  rendered.renderTab("deploys", { isVisible: true });
  return { api, rendered };
}

export async function close() {
  await rendered?.deactivate();
  rendered = null;
}
