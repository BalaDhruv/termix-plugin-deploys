import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const here = import.meta.dirname;
export const git = (dir, ...args) =>
  execFileSync(
    "git",
    [
      "-C",
      dir,
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.test",
      ...args,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();

/** The fake project as a git repository with one commit, and a config for it. */
export async function makeFixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), "deploy-runner-"));
  const beforeCleanup = [];
  t.after(async () => {
    for (const step of beforeCleanup) await step();
    await rm(root, { recursive: true, force: true });
  });
  const dir = path.join(root, "fake-project");
  await cp(path.join(here, "fake-project"), dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "first");
  const envFile = path.join(root, "fake.env");
  await writeFile(envFile, "TEST_SECRET=supersecret1\n");
  const raw = JSON.parse(
    await readFile(path.join(here, "targets.test.json"), "utf8"),
  );
  Object.assign(raw.projects[0], { dir, envFile, secretFiles: [envFile] });
  const file = path.join(root, "targets.json");
  await writeFile(file, JSON.stringify(raw));
  return {
    root,
    dir,
    file,
    raw,
    dataDir: path.join(root, "data"),
    beforeCleanup,
  };
}

export async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
