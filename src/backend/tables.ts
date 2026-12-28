import {
  boolean,
  defineTable,
  id,
  integer,
  text,
  varchar,
} from "@termix-ssh/plugin-sdk/db";

// Stored as p_deploys_deploys. Times are ISO strings from the runner.
export const deploys = defineTable(
  "deploys",
  {
    id: id(),
    runId: varchar(36).notNull(),
    projectId: varchar(64).notNull(),
    targetId: varchar(64).notNull(),
    production: boolean().notNull(),
    user: text().notNull(),
    branch: text().notNull(),
    commit: varchar(64).notNull(),
    dirty: boolean().notNull(),
    status: varchar(16).notNull(),
    exitCode: integer(),
    startedAt: varchar(32).notNull(),
    finishedAt: varchar(32),
  },
  {
    indexes: [
      {
        name: "idx_p_deploys_deploys_run_id",
        columns: ["runId"],
        unique: true,
      },
      { name: "idx_p_deploys_deploys_started_at", columns: ["startedAt"] },
    ],
  },
);

// termix-plugin migrations reads this list.
export const tables = [deploys];
