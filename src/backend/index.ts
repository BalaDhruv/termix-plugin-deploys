import type { Router } from "express";
import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import { createHistory } from "./history.js";
import { registerRoutes } from "./routes.js";
import { createRunnerClient } from "./runner-client.js";
import { deploys } from "./tables.js";

export async function activate(ctx: PluginContext) {
  const table = await ctx.db.define(deploys);
  registerRoutes(
    ctx.http.router<Router>(),
    ctx,
    createRunnerClient(ctx),
    createHistory(ctx, table),
  );
}

export async function deactivate() {
  // Everything registered through ctx is disposed by core.
}
