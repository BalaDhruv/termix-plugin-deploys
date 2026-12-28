import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { finished } from "node:stream/promises";
import { createRedactor, loadSecrets, readEnvFile } from "./redact.js";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export class RunError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function findTarget(config, projectId, targetId) {
  const project = config.projects.find((item) => item.id === projectId);
  const target = project?.targets.find((item) => item.id === targetId);
  if (!target) throw new RunError("not_found", "Unknown project or target");
  return { project, target };
}

export async function createRuns({
  dataDir,
  config,
  keep = 100,
  stopGraceMs = 10_000,
}) {
  const root = path.join(dataDir, "runs");
  const runs = new Map();
  const active = new Map(); // run id -> { child, stopping, done }
  const locks = new Map(); // project id -> run id

  const folder = (id) => path.join(root, id);
  const logFile = (id) => path.join(folder(id), "log.txt");

  async function save(run) {
    const file = path.join(folder(run.id), "meta.json");
    await writeFile(`${file}.tmp`, JSON.stringify(run, null, 2));
    await rename(`${file}.tmp`, file);
  }

  /** One failed write must not end the process: that would cut off every running deploy. */
  async function attempt(what, action) {
    try {
      await action();
    } catch (error) {
      console.error(`could not ${what}: ${error.message}`);
    }
  }

  async function prune(projectId) {
    const old = [...runs.values()]
      .filter((run) => run.projectId === projectId && run.status !== "running")
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(keep);
    for (const run of old) {
      runs.delete(run.id);
      await rm(folder(run.id), { recursive: true, force: true });
    }
  }

  await mkdir(root, { recursive: true });
  for (const id of await readdir(root)) {
    let run;
    try {
      run = JSON.parse(
        await readFile(path.join(folder(id), "meta.json"), "utf8"),
      );
    } catch {
      console.error(`skipping unreadable run ${id}`);
      continue;
    }
    // Nothing can still be running: the scripts live inside this container.
    if (run.status === "running") {
      Object.assign(run, {
        status: "interrupted",
        finishedAt: new Date().toISOString(),
      });
      await attempt(`save run ${id}`, () => save(run));
    }
    runs.set(run.id, run);
  }

  function launch(run, project, target, env, secrets) {
    const log = createWriteStream(logFile(run.id), { flags: "a" });
    // Without a listener a full disk would end the process.
    log.on("error", (error) =>
      console.error(`log of ${run.id} is incomplete: ${error.message}`),
    );
    const { RUNNER_TOKEN_FILE: _token, ...inherited } = process.env;
    const child = spawn(target.command[0], target.command.slice(1), {
      cwd: project.dir,
      env: { ...inherited, ...env },
      // Its own process group, so Stop reaches everything the script started.
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const entry = { child, stopping: false };
    // One redactor per stream: mixed mid-line, a secret could slip through in two halves.
    const redactors = [child.stdout, child.stderr].map((stream) => {
      const redactor = createRedactor(secrets);
      stream.on("data", (chunk) => log.write(redactor.write(chunk)));
      return redactor;
    });
    entry.done = new Promise((resolve) => {
      let startError;
      child.on("error", (error) => {
        startError = error;
        if (child.pid === undefined) resolve({ code: null, startError });
      });
      child.on("close", (code) => resolve({ code, startError }));
    }).then(async ({ code, startError }) => {
      for (const redactor of redactors) log.write(redactor.end());
      if (startError)
        log.write(`Could not start the script: ${startError.message}\n`);
      log.end();
      await attempt(`finish the log of ${run.id}`, () => finished(log));
      const status = entry.stopping
        ? "stopped"
        : code === 0
          ? "success"
          : "failed";
      // Save before showing it, so a finished run is never lost by a restart.
      const result = {
        ...run,
        status,
        exitCode: code,
        finishedAt: new Date().toISOString(),
      };
      await attempt(`save run ${run.id}`, () => save(result));
      Object.assign(run, result);
      active.delete(run.id);
      locks.delete(run.projectId);
      await attempt("remove old runs", () => prune(run.projectId));
      return run;
    });
    active.set(run.id, entry);
  }

  async function start({ id, projectId, targetId, user, source }) {
    if (!UUID.test(id ?? ""))
      throw new RunError("bad_request", "id must be a UUID");
    const { project, target } = findTarget(config, projectId, targetId);
    if (runs.has(id)) return runs.get(id);
    if (locks.has(projectId))
      throw new RunError(
        "busy",
        "A deploy is already running for this project",
      );
    // Both set before the first await, so two requests cannot both get through.
    locks.set(projectId, id);
    const run = {
      id,
      projectId,
      targetId,
      production: target.production,
      user,
      ...source,
      status: "running",
      exitCode: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    runs.set(id, run);
    try {
      const env = project.envFile ? await readEnvFile(project.envFile) : {};
      const secrets = await loadSecrets(project.secretFiles);
      await mkdir(folder(id), { recursive: true });
      await writeFile(logFile(id), "");
      await save(run);
      launch(run, project, target, env, secrets);
    } catch (error) {
      runs.delete(id);
      locks.delete(projectId);
      await rm(folder(id), { recursive: true, force: true });
      if (error.code === "ENOENT") {
        throw new RunError(
          "not_ready",
          `The deploy runner cannot find ${path.basename(error.path ?? "a file")}`,
        );
      }
      throw error;
    }
    return run;
  }

  async function stop(id) {
    const run = runs.get(id);
    if (!run) throw new RunError("not_found", "Unknown deploy");
    const entry = active.get(id);
    if (!entry) return run;
    entry.stopping = true;
    const signal = (name) => {
      try {
        process.kill(-entry.child.pid, name);
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    };
    signal("SIGTERM");
    const timer = setTimeout(() => signal("SIGKILL"), stopGraceMs);
    try {
      return await entry.done;
    } finally {
      clearTimeout(timer);
    }
  }

  async function readLog(id, offset, limit) {
    const run = runs.get(id);
    if (!run) throw new RunError("not_found", "Unknown deploy");
    // Read the status first: if it is final, the file is already complete.
    const ended = run.status !== "running";
    let file;
    try {
      file = await open(logFile(id));
    } catch (error) {
      if (error.code === "ENOENT")
        return { data: "", next: offset, done: ended };
      throw error;
    }
    try {
      const { size } = await file.stat();
      const buffer = Buffer.alloc(Math.max(0, Math.min(limit, size - offset)));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
      let end = bytesRead;
      // Never cut a UTF-8 character: step back to the start of the last one if more follows.
      if (offset + end < size) {
        const next = Buffer.alloc(1);
        await file.read(next, 0, 1, offset + end);
        if ((next[0] & 0xc0) === 0x80) {
          do end--;
          while (end > 0 && (buffer[end] & 0xc0) === 0x80);
        }
      }
      const next = offset + end;
      return {
        data: buffer.toString("utf8", 0, end),
        next,
        done: ended && next >= size,
      };
    } finally {
      await file.close();
    }
  }

  return {
    start,
    stop,
    readLog,
    list: () =>
      [...runs.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
  };
}
