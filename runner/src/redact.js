import { readFile } from "node:fs/promises";
import { StringDecoder } from "node:string_decoder";

const SECRET_NAME = /PASS|SECRET|TOKEN|KEY|DSN|CREDENTIAL|HASH/i;
const PATH_VALUE = /^(\/|~|\$HOME|\$\{HOME\})/;
const MIN_LENGTH = 8;
// A login inside an address, such as postgres://user:password@host/db.
const URL_LOGIN = /^[a-z][a-z0-9+.-]*:\/\/[^/\s:@]*:([^/\s]+)@/i;

/** Reads KEY=value lines. Only simple env files: no multi-line values. */
export async function readEnvFile(file) {
  const values = {};
  for (const line of (await readFile(file, "utf8")).split(/\r?\n/)) {
    const match =
      /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match) continue;
    const quoted = /^(["'])(.*?)\1(?:\s+#.*)?$/.exec(match[2]);
    // A "#" starts a comment only after a space, as in a shell.
    values[match[1]] = quoted ? quoted[2] : match[2].replace(/(^|\s+)#.*$/, "");
  }
  return values;
}

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export async function loadSecrets(files) {
  const found = new Set();
  const add = (value) => value.length >= MIN_LENGTH && found.add(value);
  for (const file of files) {
    for (const [name, value] of Object.entries(await readEnvFile(file))) {
      const password = URL_LOGIN.exec(value)?.[1];
      if (password) {
        add(value);
        add(password);
        add(decode(password));
      } else if (SECRET_NAME.test(name) && !PATH_VALUE.test(value)) {
        add(value);
      }
    }
  }
  return [...found];
}

/** Hides secret values. Holds back an unfinished line so a value split across chunks is still caught. */
export function createRedactor(values) {
  const longestFirst = values.toSorted((a, b) => b.length - a.length);
  const decoder = new StringDecoder("utf8");
  let pending = "";
  const hide = (text) =>
    longestFirst.reduce(
      (result, value) => result.replaceAll(value, "[hidden]"),
      text,
    );
  return {
    write(chunk) {
      pending += decoder.write(chunk);
      const end = pending.lastIndexOf("\n") + 1;
      const ready = pending.slice(0, end);
      pending = pending.slice(end);
      return hide(ready);
    },
    end() {
      const rest = pending + decoder.end();
      pending = "";
      return hide(rest);
    },
  };
}
