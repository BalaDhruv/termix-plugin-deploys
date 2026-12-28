import { randomUUID } from "node:crypto";
import type { Request, RequestHandler, Response, Router } from "express";
import {
  sessionOnly,
  type PluginContext,
} from "@termix-ssh/plugin-sdk/backend";
import type { Deploy } from "../shared.js";
import type { History } from "./history.js";
import { RunnerError, type RunnerClient } from "./runner-client.js";

export function registerRoutes(
  router: Router,
  ctx: PluginContext,
  runner: RunnerClient,
  history: History,
): void {
  router.use(ctx.rbac.require("use") as never);
  // Only a signed-in person may start or stop a deploy.
  const person = sessionOnly() as unknown as RequestHandler;

  /** Runs a handler and turns a runner error into its answer. */
  const handle =
    (handler: (req: Request, res: Response) => Promise<unknown>) =>
    async (req: Request, res: Response) => {
      try {
        await handler(req, res);
      } catch (error) {
        if (!(error instanceof RunnerError)) throw error;
        res
          .status(error.status)
          .json({ code: error.code, error: error.message });
      }
    };
  const param = (req: Request) => String(req.params.id);

  /**
   * @openapi
   * /plugin-api/deploys/projects:
   *   get:
   *     summary: List the projects and targets that can be deployed
   *     tags:
   *       - Deploys
   *     responses:
   *       200:
   *         description: The projects
   */
  router.get(
    "/projects",
    handle(async (_req, res) => res.json(await runner.projects())),
  );

  /**
   * @openapi
   * /plugin-api/deploys/projects/{id}/source:
   *   get:
   *     summary: Show the branch, commit and uncommitted changes a deploy would use
   *     tags:
   *       - Deploys
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The source
   */
  router.get(
    "/projects/:id/source",
    handle(async (req, res) => res.json(await runner.source(param(req)))),
  );

  /**
   * @openapi
   * /plugin-api/deploys/deploys:
   *   get:
   *     summary: List deploys, newest first
   *     tags:
   *       - Deploys
   *     responses:
   *       200:
   *         description: The deploys, and whether the runner answered
   */
  router.get(
    "/deploys",
    handle(async (_req, res) => {
      let runnerError: string | undefined;
      try {
        await history.sync((await runner.runs()).runs);
      } catch (error) {
        if (!(error instanceof RunnerError)) throw error;
        runnerError = error.code;
      }
      res.json({
        deploys: await history.list(),
        runnerOnline: !runnerError,
        runnerError,
      });
    }),
  );

  /**
   * @openapi
   * /plugin-api/deploys/deploys:
   *   post:
   *     summary: Start a deploy
   *     tags:
   *       - Deploys
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               projectId:
   *                 type: string
   *               targetId:
   *                 type: string
   *               confirmProduction:
   *                 type: boolean
   *               expected:
   *                 type: object
   *     responses:
   *       201:
   *         description: The deploy started
   *       409:
   *         description: Busy, not confirmed, or the code changed
   */
  router.post(
    "/deploys",
    person,
    handle(async (req, res) => {
      const { projectId, targetId, expected, confirmProduction } =
        req.body ?? {};
      if (
        typeof projectId !== "string" ||
        typeof targetId !== "string" ||
        typeof expected?.commit !== "string" ||
        typeof expected?.dirty !== "boolean" ||
        typeof expected?.fingerprint !== "string"
      ) {
        throw new RunnerError("bad_request", 400, "The request is incomplete");
      }
      const account = await ctx.users.get?.(ctx.currentActor() as string);
      const user = account?.username ?? "unknown";

      // Asked first, so a runner that is down leaves no entry behind.
      await runner.health();
      const id = randomUUID();
      // Saved before the call: if the answer is lost, the next sync finds the result.
      const draft: Deploy = {
        id,
        projectId,
        targetId,
        production: confirmProduction === true,
        user,
        branch: "",
        commit: expected.commit,
        dirty: expected.dirty,
        status: "running",
        exitCode: null,
        startedAt: new Date().toISOString(),
        finishedAt: null,
      };
      await history.insert(draft);
      try {
        const { run } = await runner.start({
          id,
          projectId,
          targetId,
          user,
          expected: {
            commit: expected.commit,
            dirty: expected.dirty,
            fingerprint: expected.fingerprint,
          },
          confirmProduction: confirmProduction === true,
        });
        await history.describe(run);
        await history.prune(projectId);
        res.status(201).json({ deploy: run });
      } catch (error) {
        // Any answer from the runner means it did not start. No answer is unknown.
        if (!(error instanceof RunnerError)) throw error;
        if (error.code === "offline") {
          throw new RunnerError(
            "start_unknown",
            503,
            "The deploy runner did not confirm the start. It may have started",
          );
        }
        await history.remove(id);
        throw error;
      }
    }),
  );

  /**
   * @openapi
   * /plugin-api/deploys/deploys/{id}/log:
   *   get:
   *     summary: Read part of a deploy's log
   *     tags:
   *       - Deploys
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: offset
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The text, where to continue, and whether it is complete
   */
  router.get(
    "/deploys/:id/log",
    handle(async (req, res) =>
      res.json(await runner.log(param(req), String(req.query.offset ?? "0"))),
    ),
  );

  /**
   * @openapi
   * /plugin-api/deploys/deploys/{id}/stop:
   *   post:
   *     summary: Stop a running deploy
   *     tags:
   *       - Deploys
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The stopped deploy
   */
  router.post(
    "/deploys/:id/stop",
    person,
    handle(async (req, res) => {
      const { run } = await runner.stop(param(req));
      await history.finish(run);
      res.json({ deploy: run });
    }),
  );
}
