# UI Gateway as a hosted MCP server.
#
# Arcade Deploy itself only hosts Python servers built with arcade-mcp, so a
# Node gateway cannot be deployed with `arcade deploy`. What Arcade does support
# is registering a *remote* MCP server: an HTTP MCP endpoint you run. This image
# is that endpoint. See docs/arcade-deploy.md.
#
# The gateway never writes. Mount the app you want mapped at /workspace (read
# only is enough) and point UI_GATEWAY_PROJECT at it.
FROM node:20-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json tsconfig.build.json ./
COPY packages ./packages
# scripts/ is part of tsconfig.build.json and imports evals/src helpers.
COPY evals ./evals
COPY scripts ./scripts
RUN npm ci && npm run build && npm prune --omit=dev

FROM node:20-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    UI_GATEWAY_PROJECT=/workspace \
    UI_GATEWAY_HOST=0.0.0.0 \
    UI_GATEWAY_PORT=3456
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY references ./references
COPY examples ./examples
COPY SKILL.md ./
USER node
EXPOSE 3456
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.UI_GATEWAY_PORT||3456)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "exec node dist/packages/transports/src/cli.js mcp --http --host \"$UI_GATEWAY_HOST\" --port \"$UI_GATEWAY_PORT\" --project \"$UI_GATEWAY_PROJECT\""]
