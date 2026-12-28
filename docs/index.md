Deploys starts your projects' own deploy scripts from Termix, shows the log live and keeps a history. The scripts run in a separate container, the deploy runner, so a deploy keeps going if you close the tab or Termix restarts.

## Set it up

The plugin does nothing on its own: it needs the deploy runner.

1. Start the [deploy runner](https://github.com/BalaDhruv/termix-plugin-deploys/tree/main/runner) next to Termix and connect the two. Its README has the steps, and a demo project that contacts nothing.
2. Open Settings, Deploys, and paste the runner's token.

The runner has full control of Docker on its machine, which is the same as root. Run it only where you accept that.

## Deploy

Press Deploy, then pick a project and a target. You see the branch, the commit and whether the folder has uncommitted changes. For a production target you also tick a box and answer one more question.

If the code changes after you looked at it, the deploy is refused and shows you the new state. One deploy per project can run at a time.

## Results

| Status      | Meaning                                                                             |
| ----------- | ----------------------------------------------------------------------------------- |
| success     | The script finished without an error.                                               |
| failed      | The script ended with an error. The log shows why.                                  |
| stopped     | Someone pressed Stop. Work already started on the server may go on.                 |
| interrupted | The runner stopped during the deploy, so the result is not known. Check the server. |

The last 100 deploys of each project are kept, with their logs.

## Permissions

| Permission    | What it allows                                                            |
| ------------- | ------------------------------------------------------------------------- |
| `deploys.use` | See deploys and logs, and start or stop any target, including production. |

Only admins have it at first. API keys, automations and the AI assistant cannot start or stop a deploy.
