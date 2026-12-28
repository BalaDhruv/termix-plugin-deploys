import { and, desc, eq, inArray, ne } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import type { Deploy } from "../shared.js";

// Drizzle's table types differ per database, so it is handled loosely.
type DeploysTable = any;

const KEEP = 100;
/** How long a new deploy may be missing on the runner before it counts as lost. */
const START_GRACE_MS = 60_000;

export type History = ReturnType<typeof createHistory>;

export function createHistory(ctx: PluginContext, table: DeploysTable) {
  const client = () => ctx.db.client<BetterSQLite3Database>();

  const toDeploy = ({ id: _id, runId, ...row }: any): Deploy => ({
    ...row,
    id: runId,
    production: Boolean(row.production),
    dirty: Boolean(row.dirty),
  });

  async function list(): Promise<Deploy[]> {
    const db = await client();
    const rows = await db
      .select()
      .from(table)
      .orderBy(desc(table.startedAt), desc(table.id));
    return rows.map(toDeploy);
  }

  async function insert({ id, ...deploy }: Deploy): Promise<void> {
    const db = await client();
    await db.insert(table).values({ ...deploy, runId: id });
    await ctx.db.persist();
  }

  async function remove(id: string): Promise<void> {
    const db = await client();
    await db.delete(table).where(eq(table.runId, id));
    await ctx.db.persist();
  }

  /** Fills in what only the runner knows: the branch, and whether it is production. */
  async function describe(run: Deploy): Promise<void> {
    const db = await client();
    await db
      .update(table)
      .set({
        branch: run.branch,
        production: run.production,
        startedAt: run.startedAt,
      })
      .where(eq(table.runId, run.id));
    await ctx.db.persist();
  }

  /** Saves a final result. Only a running entry can change, so results never flip. */
  async function finish(
    run: Pick<Deploy, "id" | "status" | "exitCode" | "finishedAt">,
  ): Promise<void> {
    if (run.status === "running") return;
    const db = await client();
    await db
      .update(table)
      .set({
        status: run.status,
        exitCode: run.exitCode,
        finishedAt: run.finishedAt,
      })
      .where(and(eq(table.runId, run.id), eq(table.status, "running")));
    await ctx.db.persist();
  }

  /** Updates running entries from everything the runner knows. */
  async function sync(runs: Deploy[]): Promise<void> {
    const known = new Map(runs.map((run) => [run.id, run]));
    for (const deploy of await list()) {
      if (deploy.status !== "running") continue;
      const run = known.get(deploy.id);
      if (run) {
        // Empty only when the answer to the start request was lost.
        if (!deploy.branch) await describe(run);
        await finish(run);
      } else if (Date.now() - Date.parse(deploy.startedAt) > START_GRACE_MS) {
        await finish({
          id: deploy.id,
          status: "interrupted",
          exitCode: null,
          finishedAt: new Date().toISOString(),
        });
      }
    }
  }

  async function prune(projectId: string): Promise<void> {
    const db = await client();
    const rows: { id: number }[] = await db
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.projectId, projectId), ne(table.status, "running")))
      .orderBy(desc(table.startedAt), desc(table.id));
    const old = rows.slice(KEEP).map((row) => row.id);
    if (old.length === 0) return;
    await db.delete(table).where(inArray(table.id, old));
    await ctx.db.persist();
  }

  return { list, insert, describe, remove, finish, sync, prune };
}
