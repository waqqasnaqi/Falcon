FROM node:24-slim AS build
WORKDIR /app
COPY . .
RUN npm ci && npm run build && npm prune --omit=dev

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000 WEB_ROOT=/app/apps/web/dist MIGRATIONS_DIR=/app/db/migrations DATA_DIR=/data
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/server/package.json ./apps/server/
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/db ./db
# Everything Falcon saves. Always mount a volume here, or it is lost with the container.
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 4000
CMD ["node", "--disable-warning=ExperimentalWarning", "apps/server/dist/main.js"]
