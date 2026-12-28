# Deploy runner

Runs your deploy scripts for the Deploys plugin. You need Docker with Compose, and Termix running in Docker on the same machine.

> The runner has full control of Docker on this machine, which is the same as root. Run it only where you accept that.

## 1. Get the files and make a token

Use the release tag that matches your plugin version.

```bash
git clone https://github.com/BalaDhruv/termix-plugin-deploys
cd termix-plugin-deploys/runner
mkdir -p private && chmod 700 private
(umask 077; openssl rand -hex 32 > private/token)
```

Git ignores `private/`. Never commit it.

## 2. Start it with the demo project

The demo contacts nothing. It only prints lines, fails on purpose, or waits.

```bash
docker compose -f compose.yml -f compose.demo.yml up -d --build
docker logs deploy-runner
```

The log should say `deploy-runner listening on 8090`.

## 3. Let Termix reach it

Add the runner's network to the Termix service in **your Termix** compose file, then run `docker compose up -d` there:

```yaml
services:
  termix:
    networks:
      - default
      - termix-deploy

networks:
  termix-deploy:
    external: true
```

In Termix, open Settings, Deploys. Leave the address as `http://deploy-runner:8090` and paste the contents of `private/token`. The Deploys tab now offers the demo project.

## 4. Use your own projects

1. Copy `compose.override.example.yml` to `compose.override.yml` and list your project folders, read-only. Add only the SSH keys the scripts need.
2. Copy `targets.example.json` to `private/targets.json` and list what may be deployed.
3. If a script uses SSH, put your servers' lines from `~/.ssh/known_hosts` in `private/known_hosts`.
4. Start it without the demo file:

   ```bash
   docker compose up -d --build
   ```

After you change `private/targets.json`, run `docker compose restart deploy-runner`. This cuts off a running deploy.

### targets.json

| Field                  | What it is                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| `id`                   | Lowercase letters, numbers and dashes                                                           |
| `dir`                  | The project's folder inside the runner. It must be a git repository.                            |
| `envFile`              | Optional. `KEY=value` lines given to the script as environment variables.                       |
| `secretFiles`          | Env files whose secret values are hidden in logs. Use `[]` for none.                            |
| `targets[].command`    | The script and its arguments, as a list. It runs in `dir`, without a shell.                     |
| `targets[].production` | `true` asks for confirmation. Use it for anything that touches live systems, even a dev target. |

Any mistake in this file stops the runner from starting. `docker logs deploy-runner` says what is wrong.

### What your scripts can use

- The image has `bash`, `git`, `ssh`, `curl`, `gzip`, `docker`, `docker buildx` and `docker compose`. Add more in the `Dockerfile`.
- Project folders are read-only. Scripts that write files should write to `/tmp`.
- Scripts can't ask questions. Anything that waits for an answer will hang or fail.
- If your env files contain full paths, mount those files at the same paths inside the runner.

## Good to know

- One deploy per project runs at a time.
- Restarting Termix does not stop a deploy. Restarting the runner or Docker does, and the deploy then shows as **interrupted**. Check the server before you try again.
- Results, logs and the Docker logins made by your scripts are in the `deploy-runner_data` volume.
- Values are hidden in logs when their name contains `PASS`, `SECRET`, `TOKEN`, `KEY`, `DSN`, `CREDENTIAL` or `HASH` and they have 8 or more characters, and also passwords inside URLs.

## Remove it

Remove the network from your Termix compose file and run `docker compose up -d` there. Then, in this folder:

```bash
docker compose down
```

Add `-v` to also delete the logs and saved Docker logins.

## Tests

```bash
npm test
```
