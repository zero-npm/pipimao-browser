FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e4815b5ff11cda4a541946976a4d75be8ad3aa034198628327e1e251067d79e
USER root
RUN apt-get update && apt-get install -y --no-install-recommends x11vnc openbox dbus-x11 xdotool \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY cloud/desktop/package.json cloud/desktop/package-lock.json ./cloud/desktop/
COPY cloud/desktop/electron-cache /tmp/electron-cache
RUN --mount=type=cache,target=/root/.cache/electron \
    cp -an /tmp/electron-cache/. /root/.cache/electron/ \
    && cd cloud/desktop && npm ci --ignore-scripts --registry=https://registry.npmjs.org --no-audit --no-fund \
    && NODE_USE_ENV_PROXY=1 electron_config_cache=/root/.cache/electron node node_modules/electron/install.js
COPY package.json ./package.json
COPY src ./src
COPY cloud/desktop ./cloud/desktop
COPY cloud/egress/proxy.mjs ./cloud/egress/proxy.mjs
RUN cd cloud/desktop && node build.mjs \
    && mkdir -p /home/pwuser/data/home /home/pwuser/data/electron /home/pwuser/data/downloads /home/pwuser/data/scripts \
    && chown -R pwuser:pwuser /home/pwuser/data
ENV HOME=/home/pwuser/data/home DISPLAY=:99
USER pwuser
CMD ["flock", "--exclusive", "--nonblock", "--no-fork", "/home/pwuser/data/.desktop.lock", "node", "cloud/desktop/worker.mjs"]
