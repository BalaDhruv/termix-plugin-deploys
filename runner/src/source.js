import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readlink } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Adds a command's output to the hash as it arrives, so its size does not matter. */
async function hashCommand(hash, file, args) {
  const child = spawn(file, args, { stdio: ["ignore", "pipe", "ignore"] });
  const ended = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`git ended with ${code}`)),
    );
  });
  // Wait for both together, so a failed start is never an unhandled rejection.
  await Promise.all([
    ended,
    (async () => {
      for await (const chunk of child.stdout) hash.update(chunk);
    })(),
  ]);
}

async function hashFile(hash, file) {
  const info = await lstat(file);
  if (info.isSymbolicLink()) hash.update(await readlink(file));
  else if (info.isFile())
    for await (const chunk of createReadStream(file)) hash.update(chunk);
}

/**
 * What a deploy would ship right now. The fingerprint changes whenever the
 * content of an uncommitted file does, so "still dirty" cannot hide new changes.
 */
export async function readSource(dir) {
  const git = async (...args) =>
    (await run("git", ["-C", dir, ...args], { maxBuffer: 64 * 1024 * 1024 }))
      .stdout;
  const [branch, commit, status, untracked] = await Promise.all([
    git("rev-parse", "--abbrev-ref", "HEAD"),
    git("rev-parse", "HEAD"),
    git("status", "--porcelain"),
    git("ls-files", "--others", "--exclude-standard", "-z"),
  ]);
  const hash = createHash("sha256").update(status);
  if (status) {
    await hashCommand(hash, "git", [
      "-C",
      dir,
      "diff",
      "HEAD",
      "--binary",
      "--no-ext-diff",
      "--no-textconv",
    ]);
    for (const name of untracked.split("\0").filter(Boolean)) {
      hash.update(`\0${name}\0`);
      await hashFile(hash, path.join(dir, name));
    }
  }
  return {
    branch: branch.trim(),
    commit: commit.trim(),
    dirty: status !== "",
    fingerprint: hash.digest("hex"),
  };
}
