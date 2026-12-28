FROM docker:28-cli AS docker-cli

FROM node:24-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends bash git openssh-client curl ca-certificates gzip \
  && rm -rf /var/lib/apt/lists/* \
  && git config --system --add safe.directory '*' \
  && echo 'GlobalKnownHostsFile /run/deploy/known_hosts /etc/ssh/ssh_known_hosts' > /etc/ssh/ssh_config.d/deploy-runner.conf
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker-cli /usr/local/libexec/docker/cli-plugins/ /usr/local/libexec/docker/cli-plugins/

# Logins the scripts make are kept in the data volume, not the machine's own login store.
# Plain progress keeps build logs readable; git must not write to the read-only folders.
ENV DOCKER_CONFIG=/data/docker \
    BUILDKIT_PROGRESS=plain \
    GIT_OPTIONAL_LOCKS=0

WORKDIR /app
COPY package.json ./
COPY src ./src
CMD ["node", "src/server.js"]
