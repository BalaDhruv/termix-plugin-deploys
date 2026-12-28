# AGENTS.md

This repo is a community [Termix](https://github.com/Termix-SSH/Termix) plugin and the runner it needs.
Before changing the plugin, read `node_modules/@termix-ssh/plugin-sdk/PLUGIN-GUIDE.md`.

- The plugin is at the root. It keeps the history and shows the tab, and never runs a script itself.
- `runner/` is a separate container in plain JavaScript with no packages. It runs the scripts and keeps the logs.
- The two talk over HTTP: `src/backend/runner-client.ts` calls the routes in `runner/src/server.js`. Change both together.

## Rules that must stay true

- The runner publishes no port, and every route except `/health` needs the token.
- Only commands listed in the targets file can run. Nothing from a request reaches a command.
- Production targets are refused without confirmation, in the runner and not only in the UI.
- Errors and logs never contain the token.

## Done means

- `npm test`, `npm run typecheck`, `npm run validate`, `npm run build` and `npm run format:check` pass
- `npx termix-plugin migrations --check` passes
- `npm test` passes in `runner/`
- New UI text is in `locales/en.json`, new routes have an `@openapi` block, a test and an entry in `authz.json`
- User facing changes are in `CHANGELOG.md` under the version they ship in
