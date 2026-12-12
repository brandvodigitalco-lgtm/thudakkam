# THUDAKKAM web apps (Next.js). Build context: repository root.
# docker build -f infrastructure/docker/web.Dockerfile --build-arg APP=admin_dashboard .
FROM node:22-alpine AS deps
WORKDIR /repo/web
COPY web/package.json web/package-lock.json* ./
COPY web/shared/package.json ./shared/
COPY web/public_website/package.json ./public_website/
COPY web/individual_portal/package.json ./individual_portal/
COPY web/broker_dashboard/package.json ./broker_dashboard/
COPY web/admin_dashboard/package.json ./admin_dashboard/
RUN npm ci

FROM deps AS build
ARG APP
COPY web/ ./
# Phase 8: the runtime needs only production dependencies (next, react, shared); type checkers,
# linters and build tools are removed before the files are copied to the runtime stage.
# web/.npmrc keeps devDependencies for Hostinger (include=dev); drop it here so the prune works.
RUN npm run build --workspace=${APP} \
    && rm -f .npmrc \
    && npm prune --omit=dev \
    && rm -rf ${APP}/.next/cache

FROM node:22-alpine AS runtime
ARG APP
ENV NODE_ENV=production
WORKDIR /repo/web
RUN addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /repo/web ./
USER app
ENV APP=${APP}
EXPOSE 3000
CMD ["sh", "-c", "npm run start --workspace=${APP}"]
