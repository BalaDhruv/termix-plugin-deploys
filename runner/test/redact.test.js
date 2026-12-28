import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createRedactor, loadSecrets } from "../src/redact.js";
import { makeFixture } from "./helpers.js";

test("picks secret values out of env files", async (t) => {
  const { root } = await makeFixture(t);
  const file = path.join(root, "a.env");
  await writeFile(
    file,
    [
      "# a comment",
      "CR_PASSWORD='quoted-pass'",
      'export JWT_SECRET="exported-secret"',
      "DB_DSN=postgres://u:p@h/db",
      "API_TOKEN=short",
      "ECS_SSH_KEY_PATH=/Users/me/key.pem",
      "DEPLOY_SSH_KEY=~/key.pem",
      "OTHER_KEY=$HOME/key.pem",
      "ECS_HOST=visible-host-name",
    ].join("\n"),
  );
  const values = await loadSecrets([file]);
  assert.deepEqual(values.toSorted(), [
    "exported-secret",
    "postgres://u:p@h/db",
    "quoted-pass",
  ]);
});

test("finds logins inside addresses, whatever the name", async (t) => {
  const { root } = await makeFixture(t);
  const file = path.join(root, "b.env");
  await writeFile(
    file,
    "DATABASE_URL=postgres://app:p%40ssw0rd-long@db:5432/x\nPUBLIC_URL=https://example.test/path\n",
  );
  assert.deepEqual((await loadSecrets([file])).toSorted(), [
    "p%40ssw0rd-long",
    "p@ssw0rd-long",
    "postgres://app:p%40ssw0rd-long@db:5432/x",
  ]);
});

test("ignores a comment after a value", async (t) => {
  const { root } = await makeFixture(t);
  const file = path.join(root, "c.env");
  await writeFile(
    file,
    [
      "A_TOKEN=plain-secret # note",
      "B_TOKEN='quoted # secret' # note",
      "C_TOKEN=has#hash-inside",
    ].join("\n"),
  );
  assert.deepEqual((await loadSecrets([file])).toSorted(), [
    "has#hash-inside",
    "plain-secret",
    "quoted # secret",
  ]);
});

test("a missing secret file is an error, not silently ignored", async () => {
  await assert.rejects(
    () => loadSecrets(["/nope/missing.env"]),
    /missing\.env/,
  );
});

test("hides a value split across writes", () => {
  const redactor = createRedactor(["supersecret1"]);
  const out =
    redactor.write(Buffer.from("a super")) +
    redactor.write(Buffer.from("secret1 b\nend")) +
    redactor.end();
  assert.equal(out, "a [hidden] b\nend");
});

test("hides the longer value when one contains another", () => {
  const redactor = createRedactor(["password", "password-long"]);
  assert.equal(
    redactor.write(Buffer.from("x password-long y password\n")),
    "x [hidden] y [hidden]\n",
  );
});

test("keeps a character split across writes", () => {
  const redactor = createRedactor([]);
  const bytes = Buffer.from("✓ done\n");
  assert.equal(
    redactor.write(bytes.subarray(0, 1)) + redactor.write(bytes.subarray(1)),
    "✓ done\n",
  );
});
