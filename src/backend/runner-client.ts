import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import type { Deploy, Expected, LogChunk, Project, Source } from "../shared.js";

export class RunnerError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface StartRequest {
  id: string;
  projectId: string;
  targetId: string;
  user: string;
  expected: Expected;
  confirmProduction: boolean;
}

export type RunnerClient = ReturnType<typeof createRunnerClient>;

export function createRunnerClient(ctx: PluginContext) {
  async function call<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    timeoutMs = 15_000,
  ): Promise<T> {
    const base = await ctx.settings.get<string>("runnerUrl");
    const token = await ctx.settings.get<string>("runnerToken");
    if (!base || !token || !URL.canParse(base)) {
      throw new RunnerError(
        "not_configured",
        503,
        "Set the runner address and token in the plugin settings",
      );
    }
    let response: Response;
    let data: { code?: string; error?: string };
    try {
      response = await ctx.fetch(new URL(path, base).href, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        timeoutMs,
        // The runner is on a private network. Only its own host is allowed.
        allowPrivateHosts: [new URL(base).hostname],
      });
      data = await response.json();
    } catch {
      // The cause is left out: it could hold the request's headers.
      throw new RunnerError("offline", 503, "The deploy runner did not answer");
    }
    if (!response.ok) {
      // The runner's 401 is about the token, not about the person signed in.
      if (response.status === 401) {
        throw new RunnerError(
          "bad_token",
          503,
          "The deploy runner refused the token in the plugin settings",
        );
      }
      throw new RunnerError(
        data.code ?? "internal",
        response.status >= 500 ? 502 : response.status,
        data.error ?? "The deploy runner answered with an error",
      );
    }
    return data as T;
  }

  const id = encodeURIComponent;
  return {
    health: () => call<{ ok: true }>("GET", "/health"),
    projects: () => call<{ projects: Project[] }>("GET", "/projects"),
    source: (projectId: string) =>
      call<Source>("GET", `/projects/${id(projectId)}/source`),
    runs: () => call<{ runs: Deploy[] }>("GET", "/runs"),
    start: (request: StartRequest) =>
      call<{ run: Deploy }>("POST", "/runs", request),
    log: (runId: string, offset: string) =>
      call<LogChunk>("GET", `/runs/${id(runId)}/log?offset=${id(offset)}`),
    // The runner gives a script 10 seconds to end before it is killed.
    stop: (runId: string) =>
      call<{ run: Deploy }>(
        "POST",
        `/runs/${id(runId)}/stop`,
        undefined,
        30_000,
      ),
  };
}
