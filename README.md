# Deploys for Termix

A community plugin for [Termix](https://github.com/Termix-SSH/Termix) that starts your projects' own deploy scripts, shows the log live and keeps a history.

You keep the deploy scripts you already have. You list which ones may run, and Termix gets a Deploy button for each.

- Live log, Stop button, and the last 100 deploys of each project
- Shows the branch, commit and uncommitted changes before you start
- Production targets need a tick box and a second confirmation
- Deploys keep running if you close the tab or Termix restarts
- Known secrets from your env files are hidden in logs

It does not roll back deploys, and it does not write deploy scripts for you.

## Two parts

| Part                                       | What it does                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------ |
| The plugin                                 | Adds the Deploys tab to Termix. It never runs a script itself.           |
| The deploy runner, in [`runner/`](runner/) | A container next to Termix that runs the scripts. **You need this too.** |

## Read this first

The deploy runner mounts the Docker socket so that your scripts can build images. That gives it **full control of the machine it runs on**, the same as root.

- Anyone with the `deploys.use` permission can start every target you list, including production. Only admins have it at first.
- Anyone who can change your deploy scripts can run code on that machine.
- The runner publishes no port. Only containers on its own Docker network can reach it, and they need its token.
- Hiding secrets in logs is a safety net, not a guarantee. Treat the logs as private.

## Set up

1. Start the runner and connect it to Termix: follow [runner/README.md](runner/README.md). It has a demo project that contacts nothing, so you can try it safely.
2. In Termix, open Plugins, Registries, and turn on the community registry. Then install **Deploys** from Browse.
3. Open Settings, Deploys, and paste the runner's token.

How to use the tab is in [docs/index.md](docs/index.md).

## Support

This is a community plugin, not made by the Termix team. Report bugs in this repo's issues. Do not paste tokens, env files or private log lines.

## License

Apache License 2.0. See [LICENSE](LICENSE).
