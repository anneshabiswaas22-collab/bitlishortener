# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/* && npm install -g pnpm@9.15.9
WORKDIR /app
RUN chown node:node /app
USER node
COPY --chown=node:node . .
ENV NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1
RUN pnpm install --frozen-lockfile && pnpm turbo build --filter='web^...' --concurrency=1
# Next needs the public deployment URLs during compilation. Keep the env file
# out of image layers and out of the build context.
RUN --mount=type=secret,id=web_env,target=/app/apps/web/.env,uid=1000,required=true \
    ANALYTICS_PROVIDER=postgres pnpm --filter web build
ENV NODE_ENV=production
EXPOSE 8888
CMD ["pnpm", "--filter", "web", "start", "-H", "0.0.0.0", "-p", "8888"]
