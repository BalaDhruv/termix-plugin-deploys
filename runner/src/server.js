import { timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { loadConfig } from "./config.js";
import { createRuns, findTarget, RunError } from "./runs.js";
import { readSource } from "./source.js";

const PORT = 8090;
const MAX_BODY = 16 * 1024;
const LOG_CHUNK = 256 * 1024;
const MIN_TOKEN = 32;
const STATUS = {
  unauthorized: 401,
  not_found: 404,
  bad_request: 400,
  busy: 409,
  not_ready: 409,
  source_changed: 409,
  confirm_required: 409,
};

async function readBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    // Keep reading past the limit so the answer reaches the caller, but keep nothing.
    if (size <= MAX_BODY) chunks.push(chunk);
  }
  let body;
  try {
    if (size <= MAX_BODY)
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    // Falls through to the error below.
  }
  if (!body || typeof body !== "object")
    throw new RunError("bad_request", "The request body is not valid");
  return body;
}

export function createServer({ config, runs, token }) {
  const expectedAuth = Buffer.from(`Bearer ${token}`);
  const authorized = (request) => {
    const given = Buffer.from(request.headers.authorization ?? "");
    return (
      given.length === expectedAuth.length &&
      timingSafeEqual(given, expectedAuth)
    );
  };

  async function startRun(request) {
    const { id, projectId, targetId, user, expected, confirmProduction } =
      await readBody(request);
    if (
      typeof user !== "string" ||
      !user ||
      typeof expected?.commit !== "string" ||
      typeof expected?.dirty !== "boolean" ||
      typeof expected?.fingerprint !== "string"
    ) {
      throw new RunError("bad_request", "user and expected are required");
    }
    const { project, target } = findTarget(config, projectId, targetId);
    if (target.production && confirmProduction !== true) {
      throw new RunError(
        "confirm_required",
        "Production deploys need confirmation",
      );
    }
    const source = await readSource(project.dir);
    if (
      ["commit", "dirty", "fingerprint"].some(
        (key) => source[key] !== expected[key],
      )
    ) {
      throw new RunError(
        "source_changed",
        "The code changed since it was shown",
      );
    }
    return { run: await runs.start({ id, projectId, targetId, user, source }) };
  }

  async function route(request) {
    const url = new URL(request.url, "http://runner");
    const key = `${request.method} ${url.pathname}`;
    if (key === "GET /health") return [200, { ok: true }];
    if (!authorized(request))
      throw new RunError("unauthorized", "Wrong or missing token");

    if (key === "GET /projects") {
      const projects = config.projects.map(({ id, name, targets }) => ({
        id,
        name,
        targets: targets.map((target) => ({
          id: target.id,
          name: target.name,
          production: target.production,
        })),
      }));
      return [200, { projects }];
    }
    if (key === "GET /runs") return [200, { runs: runs.list() }];
    if (key === "POST /runs") return [201, await startRun(request)];

    const [, section, id, action, extra] = url.pathname.split("/");
    if (extra === undefined) {
      if (
        request.method === "GET" &&
        section === "projects" &&
        action === "source"
      ) {
        const project = config.projects.find((item) => item.id === id);
        if (project) return [200, await readSource(project.dir)];
      }
      if (request.method === "GET" && section === "runs" && action === "log") {
        const offset = url.searchParams.get("offset") ?? "0";
        if (!/^\d{1,15}$/.test(offset))
          throw new RunError("bad_request", "offset must be a whole number");
        return [200, await runs.readLog(id, Number(offset), LOG_CHUNK)];
      }
      if (
        request.method === "POST" &&
        section === "runs" &&
        action === "stop"
      ) {
        return [200, { run: await runs.stop(id) }];
      }
    }
    throw new RunError("not_found", "Not found");
  }

  return http.createServer(async (request, response) => {
    let status;
    let body;
    try {
      [status, body] = await route(request);
    } catch (error) {
      status = STATUS[error.code] ?? 500;
      if (status === 500) console.error(error);
      body =
        status === 500
          ? { code: "internal", error: "The runner hit an unexpected error" }
          : { code: error.code, error: error.message };
    }
    response.writeHead(status, {
      "content-type": "application/json",
      "cache-control": "no-store",
    });
    response.end(JSON.stringify(body));
  });
}

async function main() {
  const { TARGETS_FILE, DATA_DIR, RUNNER_TOKEN_FILE } = process.env;
  const token = (await readFile(RUNNER_TOKEN_FILE, "utf8")).trim();
  if (token.length < MIN_TOKEN)
    throw new Error(`The token must be at least ${MIN_TOKEN} characters`);
  const config = await loadConfig(TARGETS_FILE);
  const runs = await createRuns({ dataDir: DATA_DIR, config });
  createServer({ config, runs, token }).listen(PORT, () =>
    console.log(`deploy-runner listening on ${PORT}`),
  );
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) await main();
