# A baseball league site: one Node process that serves the pages and the API, no browser and no Python. Build it from
# the repo's top folder:
#   docker build -f league-site/Dockerfile -t league-site .
# Its settings come from the host as environment variables, PORT among them (5000 when the host sets none).

# The build runs on the machine's own kind of processor, and what it makes runs on any.
FROM --platform=$BUILDPLATFORM node:22 AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Install scripts are skipped: the only ones here fetch a browser and native code this build does not use.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
COPY --from=build /app/dist/league-site/package.json /app/dist/league-site/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
# The site builds its own database from migrations/, and asks that database to wake it with league-site/setup/wake.sql.
COPY migrations ./migrations
COPY league-site/setup/wake.sql ./league-site/setup/
# For a host's own server (compose.yaml): what makes its keys, and the folder they are kept in, open to the site's user.
COPY league-site/setup/keys.mjs ./
RUN mkdir /keys && chown node:node /keys
COPY --from=build /app/dist/league-site/public ./public
COPY --from=build /app/dist/league-site/index.cjs ./
USER node
# Long enough to start and look at the database; a catch-up after a long sleep goes on behind it.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 5000}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Node runs as the only process and stops on SIGTERM by itself, so no shell or init sits in front of it.
CMD ["node", "index.cjs"]
