# Cloud Run container for Setu's forecast + allocate agents.
#
# IMPORTANT: build context must be the REPO ROOT, not this directory --
# this Dockerfile COPYs dashboard/api/agents/*.py (which it does not own
# and must not duplicate/fork) alongside services/api-agents/ itself.
# Build from the repo root with:
#
#   docker build -f services/api-agents/Dockerfile -t setu-api-agents .
#
# Running -f from elsewhere (e.g. `docker build .` from inside
# services/api-agents/) will NOT see dashboard/ and will fail the COPY
# below with "not found".

FROM python:3.11-slim

# PuLP's wheel bundles a Linux CBC binary (pulp/solverdir/cbc/linux/64/...)
# alongside the win/osx/linux-32/linux-arm64 ones. dashboard/vercel.json's
# `excludeFiles: "**/pulp/solverdir/cbc/{win,osx,linux/32,linux/arm64}/**"`
# rule is Vercel-side proof that pulp ships a working linux/64 CBC binary
# in the wheel already -- Vercel was only pruning the OTHER platforms to
# shrink its deployment bundle, not adding a binary that wasn't there. This
# image is linux/amd64 by default (matches Cloud Run's default build
# platform), so `pip install pulp` alone is expected to provide a working
# CBC binary with no extra apt packages or manual solver install. No
# exclude-style pruning is needed here since Docker image size is not the
# same hard constraint Vercel's bundle limit is.
WORKDIR /app

# Install Python dependencies first (better Docker layer caching -- this
# layer only invalidates when requirements.txt changes, not on every code
# edit).
COPY services/api-agents/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

# Copy the actual agent business logic from the Vercel deployment,
# UNMODIFIED. This Dockerfile does not edit, fork, or duplicate these
# files -- app.py imports run() directly from them at runtime.
COPY dashboard/api/agents/forecast.py dashboard/api/agents/forecast.py
COPY dashboard/api/agents/allocate.py dashboard/api/agents/allocate.py

# Copy this service's own Flask wrapper.
COPY services/api-agents/app.py services/api-agents/app.py

# Cloud Run injects $PORT at runtime (defaults to 8080) and expects the
# container to listen on 0.0.0.0:$PORT. EXPOSE 8080 documents the default;
# gunicorn below binds the actual $PORT env var so this still works if
# Cloud Run ever passes a different value.
EXPOSE 8080
ENV PORT=8080

# gunicorn, not Flask's `app.run()` dev server, is the production WSGI
# server for the container (Flask's dev server is single-threaded,
# unoptimized, and explicitly documented as unfit for production use).
# --chdir services/api-agents so `app:app` resolves against app.py's own
# directory regardless of the image's WORKDIR.
CMD exec gunicorn --chdir services/api-agents --bind 0.0.0.0:$PORT --workers 1 --threads 8 --timeout 0 app:app
