ARG BUILD_FROM
ARG BUILD_ARCH
ARG BUILD_VERSION

# ──────────────────────────────────────────────
# Stage 1: Build the Next.js application
# ──────────────────────────────────────────────
# Same major as the runtime stage (Alpine's nodejs=~22) and the engines field,
# so the standalone bundle is built by the Node it will run on.
FROM node:22-alpine AS builder
ARG BUILD_VERSION

RUN apk add --no-cache git
RUN npm install -g corepack@latest && corepack enable && corepack prepare pnpm@10.19.0 --activate

WORKDIR /build

# Build the app from local vendored source under app/. No external clone,
# so edits made here actually ship in the image.
COPY app/ .

# Create minimal .env for build (real values injected at runtime by s6 run script)
RUN echo 'DATABASE_URL="postgresql://build:build@localhost:5432/build"' > .env && \
    echo 'POSTGRES_URL="postgresql://build:build@localhost:5432/build"' >> .env && \
    echo 'AUTH_SECRET="build-placeholder"' >> .env && \
    echo 'AUTH_DISCORD_ID="build-placeholder"' >> .env && \
    echo 'AUTH_DISCORD_SECRET="build-placeholder"' >> .env

RUN pnpm install --frozen-lockfile

# Enable standalone output for minimal container
ENV NEXT_TELEMETRY_DISABLED=1
# The Supervisor passes the add-on version from config.json; the UI shows it.
ENV NEXT_PUBLIC_APP_VERSION=${BUILD_VERSION}
RUN pnpm --filter @acme/nextjs build

# ──────────────────────────────────────────────
# Stage 2: Production runtime on HA base image
# ──────────────────────────────────────────────
FROM ${BUILD_FROM}

# Install Node.js, Python (for Garmin sync), PostgreSQL
RUN apk add --no-cache \
    nodejs=~22 \
    npm \
    python3 \
    py3-pip \
    postgresql16 \
    postgresql16-client \
    curl \
    tzdata

# Create PostgreSQL data directory
RUN mkdir -p /data/postgresql && chown -R postgres:postgres /data/postgresql

# Install garminconnect Python package for direct Garmin API sync.
# PINNED: garmin-auth-server.py uses the garth-based API (client.garth.*,
# garth.sso.resume_login) which garminconnect >=0.3.0 removed entirely
# (native OAuth rewrite). 0.2.40 is the last garth-based release and allows
# garth >=0.5.17,<0.7.0. Do not unpin without migrating the auth server.
RUN pip3 install --no-cache-dir --break-system-packages \
    garminconnect==0.2.40 \
    garth==0.6.3 \
    flask \
    psycopg2-binary \
    requests

WORKDIR /app

# Copy built Next.js standalone app (includes all bundled dependencies)
COPY --from=builder /build/apps/nextjs/.next/standalone ./
COPY --from=builder /build/apps/nextjs/.next/static ./apps/nextjs/.next/static
COPY --from=builder /build/apps/nextjs/public ./apps/nextjs/public

# Copy DB schema files for drizzle-kit push at runtime (skip pnpm catalog package.json)
COPY --from=builder /build/packages/db/src /app/packages/db/src
COPY --from=builder /build/packages/db/drizzle.config.ts /app/packages/db/drizzle.config.ts
COPY --from=builder /build/packages/db/tsconfig.json /app/packages/db/tsconfig.json
RUN cd /app/packages/db && \
    echo '{"name":"db-push","private":true}' > package.json && \
    npm install drizzle-kit drizzle-orm drizzle-zod pg zod typescript @types/pg

# Copy addon rootfs (s6 service, sync script, AI backend lib)
COPY rootfs /
# The manifest's option defaults, read when options are restored after a
# reinstall (rootfs/app/scripts/restore-options.jq).
COPY config.json /app/addon-config.json

# Ensure s6-overlay init and run scripts are executable
RUN chmod +x /init 2>/dev/null || true \
    && find /etc/s6-overlay -name "run" -exec chmod +x {} \;

# Data directory (persisted via HA addon config mapping)
RUN mkdir -p /data /data/garmin-tokens /app/logs

# Labels for HA addon
ARG BUILD_ARCH
ARG BUILD_VERSION
LABEL \
    io.hass.name="Pacer" \
    io.hass.description="AI-powered sport scientist for Garmin athletes" \
    io.hass.arch="${BUILD_ARCH}" \
    io.hass.type="addon" \
    io.hass.version="${BUILD_VERSION}"
