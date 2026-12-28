import { readFile } from "node:fs/promises";
import path from "node:path";

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

function check(ok, message) {
  if (!ok) throw new Error(`targets file: ${message}`);
}

function checkIds(items, where) {
  check(
    Array.isArray(items) && items.length > 0,
    `${where} must be a non-empty list`,
  );
  const seen = new Set();
  for (const item of items) {
    check(ID.test(item?.id ?? ""), `${where}: "${item?.id}" is not a valid id`);
    check(!seen.has(item.id), `${where}: "${item.id}" is a duplicate id`);
    check(
      typeof item.name === "string" && item.name,
      `${where}: "${item.id}" needs a name`,
    );
    seen.add(item.id);
  }
}

const isAbsolute = (value) =>
  typeof value === "string" && path.isAbsolute(value);

/** Loads the list of what may be deployed. Any mistake in it stops the runner from starting. */
export async function loadConfig(file) {
  const { projects } = JSON.parse(await readFile(file, "utf8"));
  checkIds(projects, "projects");
  for (const project of projects) {
    check(
      isAbsolute(project.dir),
      `${project.id}: dir must be an absolute path`,
    );
    check(
      project.envFile === undefined || isAbsolute(project.envFile),
      `${project.id}: envFile must be an absolute path`,
    );
    check(
      Array.isArray(project.secretFiles) &&
        project.secretFiles.every(isAbsolute),
      `${project.id}: secretFiles must be a list of absolute paths`,
    );
    checkIds(project.targets, `${project.id} targets`);
    for (const target of project.targets) {
      const where = `${project.id}/${target.id}`;
      check(
        typeof target.production === "boolean",
        `${where}: production must be true or false`,
      );
      check(
        Array.isArray(target.command) &&
          target.command.length > 0 &&
          target.command.every((part) => typeof part === "string" && part),
        `${where}: command must be a non-empty list of strings`,
      );
    }
  }
  return { projects };
}
