# syntax=docker/dockerfile:1
#
# Combined image: API + build worker in one container.
#
#   docker build -t rwaft .
#
# This is the default `./Dockerfile` so a single-service host (one Render web
# service) works without extra configuration.
#
# Running the two as separate services is still preferred -- see Dockerfile.api,
# Dockerfile.worker and render.yaml. They have very different resource profiles
# (the API is idle and latency-sensitive; the worker pegs a CPU for minutes and
# needs disk), and in this combined image a build that exhausts memory takes the
# API down with it.

FROM oven/bun:1-debian

# node/npm: the worker shells out to npm to install and build *user* projects.
# git:      simple-git clones submitted repositories.
# tini:     reaps zombies and forwards SIGTERM so graceful shutdown runs.
#           711: a program its user can't read runs non-dumpable, so a user build
#           can't read the secrets in its environment through /proc/1/environ.
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    git \
    ca-certificates \
    tini \
    && curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && chmod 711 /usr/bin/tini \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
WORKDIR /app

# Dependency manifests first, so a source-only change reuses these layers.
COPY backend-services/package.json backend-services/bun.lock* ./backend-services/
COPY build-services/package.json build-services/bun.lock* ./build-services/

# --frozen-lockfile keeps the image reproducible: a build can never silently
# resolve a different dependency tree than the one that was tested.
RUN cd /app/backend-services && bun install --frozen-lockfile
RUN cd /app/build-services  && bun install --frozen-lockfile

# The npm packages get_component can add to a generated site, in bun's npm
# cache so builds install them with --prefer-offline. See Dockerfile.worker.
COPY build-services/registry/shadcn/prefetch/package.json /tmp/shadcn-prefetch/package.json
RUN cd /tmp/shadcn-prefetch \
    && npm install --include=dev --legacy-peer-deps --ignore-scripts --no-audit --no-fund --loglevel=warn --cache /home/bun/.npm \
    && rm -rf /tmp/shadcn-prefetch \
    && chown -R bun:bun /home/bun/.npm

# The Minimalist design's packages beyond shadcn's (Geist, the typography
# plugin, what blocks use), cached the same way. See Dockerfile.worker.
COPY build-services/registry/blocks/prefetch/package.json /tmp/minimalist-prefetch/package.json
RUN cd /tmp/minimalist-prefetch \
    && npm install --include=dev --legacy-peer-deps --ignore-scripts --no-audit --no-fund --loglevel=warn --cache /home/bun/.npm \
    && rm -rf /tmp/minimalist-prefetch \
    && chown -R bun:bun /home/bun/.npm

# The orza design mode's packages. See Dockerfile.worker.
COPY build-services/registry/orza/prefetch/package.json /tmp/orza-prefetch/package.json
RUN cd /tmp/orza-prefetch \
    && npm install --include=dev --legacy-peer-deps --ignore-scripts --no-audit --no-fund --loglevel=warn --cache /home/bun/.npm \
    && rm -rf /tmp/orza-prefetch \
    && chown -R bun:bun /home/bun/.npm

COPY backend-services ./backend-services
COPY build-services ./build-services
COPY docker/start.sh /app/start.sh

# User projects are built here rather than inside /app: node_modules trees run to
# hundreds of megabytes and the application directory on a PaaS instance is small.
ENV BUILD_ROOT=/tmp/rwaft-builds

# Memory guard rails, and they matter more here than in the split images: in
# this container the API, the worker and a user's npm install and bundler all
# share one memory limit, so a build that overruns restarts the API too.
#
# JOB_CONCURRENCY=1 works on one person's job at a time, and BUILD_CONCURRENCY=1
# never runs two installs or bundlers at once — the fastest way to hit the
# limit. On a larger instance raise the first one first: most of a job is
# waiting for the AI.
#
# BUILD_HEAP_MB caps V8's old space in the children we spawn. V8 otherwise sizes
# its heap from the HOST's RAM rather than the container's cgroup limit, so Node
# grows past the limit and gets killed instead of collecting garbage. Raise it
# if you give this service a larger instance.
ENV JOB_CONCURRENCY=1
ENV BUILD_CONCURRENCY=1
ENV BUILD_HEAP_MB=256

RUN chmod +x /app/start.sh \
    && mkdir -p /tmp/rwaft-builds \
    && chown -R bun:bun /app /tmp/rwaft-builds

# Drop privileges -- the oven/bun images ship a non-root `bun` user.
USER bun

ENV PORT=3000
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD bun --eval "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/app/start.sh"]
