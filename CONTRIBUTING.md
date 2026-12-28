# Contributing to Deploys

You need Node 24.

```bash
npm install
npm test           # run the plugin's tests
npm run typecheck
npm run validate   # check manifest.json
npm run build      # build into dist/
npm run pack       # pack dist/ into a .tmxplug
npm run format     # format the code with Prettier
```

The deploy runner has its own tests and no packages to install:

```bash
cd runner && npm test
```

To try both by hand, use the demo project in [runner/README.md](runner/README.md). It contacts nothing.
