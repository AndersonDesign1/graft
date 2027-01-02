#!/usr/bin/env bash
# Graft container boot (P7.2): [infra] → migrate → compile → [harden] → serve.
#
# GRAFT_MODE=all-in-one (default): start embedded Postgres 18 + MinIO first.
# GRAFT_MODE=serve: DATABASE_URL (+ S3_*) point at external services.
#
# Project: GRAFT_PROJECT_DIR (a project in the image), else /project when
# mounted (graft.config.ts + content/), else the baked
# example. Mounted projects get a node_modules symlink into the workspace's
# resolution shim (deploy/docker/project) — pre-1.0 the @usegraft/* packages are
# unpublished, so the image provides them.
set -euo pipefail

log() { echo "[graft] $*"; }

GRAFT_MODE="${GRAFT_MODE:-all-in-one}"
PORT="${PORT:-3903}"

# ── Embedded infra (all-in-one) ─────────────────────────────────────────────
if [ "$GRAFT_MODE" = "all-in-one" ]; then
  log "starting embedded Postgres 18…"
  # The official image's entrypoint: initdb on first boot, then postgres.
  docker-entrypoint.sh postgres &

  log "starting embedded MinIO…"
  mkdir -p /data
  minio server /data --address ":9000" --console-address ":9001" &

  export DATABASE_URL="${DATABASE_URL:-postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@127.0.0.1:5432/${POSTGRES_DB}}"

  for i in $(seq 1 60); do
    pg_isready -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -q && break
    [ "$i" = 60 ] && { log "Postgres did not become ready"; exit 1; }
    sleep 1
  done
  log "Postgres is ready"

  for i in $(seq 1 60); do
    curl -fsS "http://127.0.0.1:9000/minio/health/live" >/dev/null 2>&1 && break
    [ "$i" = 60 ] && { log "MinIO did not become ready"; exit 1; }
    sleep 1
  done
  log "MinIO is ready"
fi

: "${DATABASE_URL:?DATABASE_URL is required in GRAFT_MODE=serve (point it at your Postgres)}"

# ── No bucket named in serve mode ───────────────────────────────────────────
# The image's S3_* defaults describe the embedded MinIO, which only exists in
# all-in-one. A host that runs this image with a managed database and no bucket
# (the one-click deploys) would otherwise spend a minute at boot asking a
# server that is not there, then fail. Unset, Studio says uploads need S3_*.
# Only when all four are still the Dockerfile's values: an operator who runs
# their own MinIO on loopback with any other key, secret or bucket keeps it.
if [ "$GRAFT_MODE" = "serve" ] \
  && [ "${S3_ENDPOINT:-}" = "http://127.0.0.1:9000" ] \
  && [ "${S3_ACCESS_KEY:-}" = "graft" ] \
  && [ "${S3_SECRET_KEY:-}" = "graftsecret" ] \
  && [ "${S3_BUCKET:-}" = "graft-assets" ]; then
  unset S3_ENDPOINT S3_ACCESS_KEY S3_SECRET_KEY S3_BUCKET
  GRAFT_ENSURE_BUCKET=0
  log "no asset bucket configured: set S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY and S3_BUCKET for uploads"
fi

# ── Asset bucket (idempotent; skip with GRAFT_ENSURE_BUCKET=0 for R2 etc.) ──
# A SigV4-signed PUT Bucket straight from curl, so the image carries no `mc`.
# 200 is created, 409 is already there. No answer (000) or a 5xx means storage
# is still starting, which in the split topology is normal at boot, so those
# retry against a 60s deadline, the same minute the embedded MinIO gets above.
# A deadline rather than a try count, because each attempt can take up to its
# 5s --max-time against an endpoint that drops packets instead of refusing
# them. The last attempt can overrun the deadline by that much at most.
#
# Storage that never answers fails the boot. Serving without a bucket would
# look healthy and break every upload until a restart. A real answer other than
# 200 or 409, such as 403 from a key that may not create buckets, only warns,
# because a managed bucket can already exist behind it.
if [ "${GRAFT_ENSURE_BUCKET:-1}" = "1" ]; then
  bucket_status=000
  bucket_deadline=$((SECONDS + 60))
  while :; do
    bucket_status=$(curl -s -o /dev/null -w '%{http_code}' -X PUT \
      --connect-timeout 2 --max-time 5 \
      -H 'Content-Length: 0' \
      --aws-sigv4 "aws:amz:${S3_REGION:-us-east-1}:s3" \
      --user "${MINIO_ROOT_USER:-$S3_ACCESS_KEY}:${MINIO_ROOT_PASSWORD:-$S3_SECRET_KEY}" \
      "${S3_ENDPOINT%/}/${S3_BUCKET}") || true
    case "$bucket_status" in 000 | 5??) ;; *) break ;; esac
    [ "$SECONDS" -ge "$bucket_deadline" ] && break
    sleep 1
  done
  case "$bucket_status" in
    200 | 409) log "asset bucket ${S3_BUCKET} ready" ;;
    000 | 5??)
      log "storage at ${S3_ENDPOINT} did not answer (last HTTP ${bucket_status}); set GRAFT_ENSURE_BUCKET=0 if the bucket is managed elsewhere"
      exit 1
      ;;
    *) log "WARNING: could not ensure bucket ${S3_BUCKET} (HTTP ${bucket_status}; set GRAFT_ENSURE_BUCKET=0 if it is managed elsewhere)" ;;
  esac
fi

# ── Project selection ───────────────────────────────────────────────────────
# GRAFT_PROJECT_DIR names a project inside the image, such as the starter the
# one-click deploys serve (deploy/starter). Otherwise /project when mounted,
# else the example.
if [ -n "${GRAFT_PROJECT_DIR:-}" ]; then
  [ -f "$GRAFT_PROJECT_DIR/graft.config.ts" ] || { log "GRAFT_PROJECT_DIR=$GRAFT_PROJECT_DIR has no graft.config.ts"; exit 1; }
  PROJECT_DIR="$GRAFT_PROJECT_DIR"
elif [ -f /project/graft.config.ts ]; then
  PROJECT_DIR=/project
else
  PROJECT_DIR=/opt/graft/examples/landing-page
  log "no project mounted at /project — serving the example project"
fi
if [ "$PROJECT_DIR" != /opt/graft/examples/landing-page ] && [ ! -e "$PROJECT_DIR/node_modules" ]; then
  ln -s /opt/graft/deploy/docker/project/node_modules "$PROJECT_DIR/node_modules"
  log "linked $PROJECT_DIR/node_modules → the image's @usegraft/* packages"
fi
cd "$PROJECT_DIR"

# ── migrate → compile (operator credential) ─────────────────────────────────
log "applying schema migrations…"
node /opt/graft/packages/core/scripts/migrate.mjs

log "compiling authored content…"
graft compile

# A project whose content lives in the database starts from its files once.
# Safe on every boot: the import only brings in documents with no published
# version, so it never overwrites an edit and never brings back a deletion.
if [ "${GRAFT_IMPORT_CONTENT:-0}" = "1" ]; then
  log "importing content files the database does not have yet…"
  graft content import
fi

# ── Hardening: serve under a runtime role that can never decide approvals.
# Default ON in all-in-one, where the container owns the database and creates
# the role in a cluster that is nothing but its own. In GRAFT_MODE=serve the
# database belongs to the operator, and altering a role on every boot is not a
# defensible default, so it stays opt-in there: set GRAFT_RUNTIME_PASSWORD.
# GRAFT_HARDEN=0 turns it off anywhere.
#
# This used to cost the deployment its MCP content writes, which is why it was
# opt-in everywhere. The runtime role projects content now, so it costs nothing.
# Supplying a password is itself an opt-in, in either mode. An explicit
# GRAFT_HARDEN always wins, so a password left in a compose file does not
# override someone deliberately turning hardening off.
if [ "$GRAFT_MODE" = "all-in-one" ] || [ -n "${GRAFT_RUNTIME_PASSWORD:-}" ]; then
  HARDEN_DEFAULT=1
else
  HARDEN_DEFAULT=0
fi
GRAFT_HARDEN="${GRAFT_HARDEN:-$HARDEN_DEFAULT}"

if [ "$GRAFT_HARDEN" = "1" ]; then
  ROLE="$(printf '%s' "${GRAFT_RUNTIME_ROLE:-graft_runtime}" | tr '[:upper:]' '[:lower:]')"
  # No password given: the embedded database is the container's own, so a
  # per-boot secret is the right default. Nothing outside connects as this
  # role, and leaving it unlogged keeps it out of the container's output.
  GRAFT_RUNTIME_PASSWORD="${GRAFT_RUNTIME_PASSWORD:-$(openssl rand -hex 24)}"
  export GRAFT_RUNTIME_ROLE="$ROLE"
  log "hardening runtime role ${ROLE}…"
  # The role name and password go in as psql variables and are quoted by
  # format() (%I for the name, %L for the password), never spliced into the
  # SQL text. `graft harden` writes the name unquoted, so it is lowercased
  # here to name the same role in both places.
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
    -v "role=$ROLE" -v "pw=$GRAFT_RUNTIME_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN', :'role')
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'role')
\gexec
SELECT format('ALTER ROLE %I WITH LOGIN PASSWORD %L', :'role', :'pw')
\gexec
SQL
  graft harden "$ROLE"
  # One-shot env prefix, not an export: the password already travels in
  # DATABASE_URL, and `graft serve` has no reason to hold a second copy.
  export DATABASE_URL="$(GRAFT_RUNTIME_PASSWORD="$GRAFT_RUNTIME_PASSWORD" node -e "
    const u = new URL(process.env.DATABASE_URL);
    u.username = process.env.GRAFT_RUNTIME_ROLE || 'graft_runtime';
    u.password = process.env.GRAFT_RUNTIME_PASSWORD;
    console.log(u.href);
  ")"
  log "serving as ${ROLE} (serves, projects content, requests approvals — never decides one)"
fi

# ── Studio's public address ─────────────────────────────────────────────────
# Invitation and password links are built from GRAFT_STUDIO_URL, else from the
# request, which behind a host's TLS proxy reads http://<Host>. Both are wrong
# for a link that carries a token: http sends it in the clear, and Host is
# whatever the caller sent. So when it is unset, take the address the host
# itself publishes for this service. Nothing here reads a request header.
if [ -z "${GRAFT_STUDIO_URL:-}" ]; then
  if [ -n "${RENDER_EXTERNAL_URL:-}" ]; then
    GRAFT_STUDIO_URL="$RENDER_EXTERNAL_URL"
  elif [ -n "${RAILWAY_PUBLIC_DOMAIN:-}" ]; then
    GRAFT_STUDIO_URL="https://${RAILWAY_PUBLIC_DOMAIN}"
  elif [ -n "${FLY_APP_NAME:-}" ]; then
    GRAFT_STUDIO_URL="https://${FLY_APP_NAME}.fly.dev"
  fi
  if [ -n "${GRAFT_STUDIO_URL:-}" ]; then
    export GRAFT_STUDIO_URL
    log "Studio links use ${GRAFT_STUDIO_URL} (set GRAFT_STUDIO_URL for a custom domain)"
  fi
fi

# ── Identity defaults: never expose an unauthenticated MCP surface ──────────
# Anonymous MCP is refused unless explicitly allowed; the container never
# opts in. (Replaces GRAFT_MCP_REQUIRE_AUTH=1, which is now the default.)
export GRAFT_MCP_ALLOW_ANONYMOUS="${GRAFT_MCP_ALLOW_ANONYMOUS:-0}"
if [ -z "${GRAFT_DEV_TOKEN:-}" ] && [ -z "${GRAFT_TRUSTED_ISSUERS:-}" ]; then
  export GRAFT_DEV_TOKEN="$(openssl rand -hex 24)"
  log "no identity configured — generated a dev token for this run:"
  log "  GRAFT_DEV_TOKEN=${GRAFT_DEV_TOKEN}"
  log "  (set GRAFT_DEV_TOKEN or GRAFT_TRUSTED_ISSUERS yourself for a stable identity)"
fi

log "starting graft serve on :${PORT} (project: ${PROJECT_DIR})"
exec graft serve --host "${HOST:-0.0.0.0}" --port "$PORT"
