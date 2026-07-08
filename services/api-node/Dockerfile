# Cloud Run image for Setu's Node API handlers (parallel deployment to
# Vercel — see services/api-node/README.md).
#
# BUILD CONTEXT MUST BE THE REPO ROOT, not services/api-node/:
#   docker build -f services/api-node/Dockerfile -t setu-api-node .
#
# Why: services/api-node/server.js imports handler functions straight out of
# dashboard/api/**/*.js via relative paths ("../../dashboard/api/..."), and
# those handlers in turn import dashboard/lib/*.js. Both dashboard/ and
# services/api-node/ must exist side by side inside the image at the same
# relative layout they have in the repo.
#
# node_modules placement: dashboard/lib/*.js do bare-specifier imports
# (firebase-admin, twilio, @google/genai) that Node resolves by walking UP
# from the importing file's directory (dashboard/lib -> dashboard -> /app).
# Installing dependencies at /app (the common ancestor of both dashboard/
# and services/api-node/) makes /app/node_modules resolvable from both
# trees, so services/api-node/package.json lists every runtime dependency
# those lib files need (express + firebase-admin + twilio + @google/genai),
# not just express.

FROM node:20-slim AS base
WORKDIR /app

# Install once, at the shared root, so /app/node_modules is visible to code
# under both /app/dashboard and /app/services/api-node.
COPY services/api-node/package.json ./package.json
RUN npm install --omit=dev

# Now bring in the actual source trees.
COPY dashboard ./dashboard
COPY services/api-node ./services/api-node

ENV NODE_ENV=production
# Cloud Run sets PORT itself and expects the container to listen on it;
# 8080 is the documented default / local fallback (see server.js).
ENV PORT=8080
EXPOSE 8080

CMD ["node", "services/api-node/server.js"]
