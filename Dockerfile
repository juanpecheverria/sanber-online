# Needs the web export first: npm run build
FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production APP_ENV=production HOST=0.0.0.0 PORT=8080 WEB_DIR=/app/web \
  DB_FILE=/data/bar.sqlite LOG_DIR=/data/logs
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY protocol/src ./protocol/src
COPY server/src ./server/src
COPY build/web-release ./web
# Mount a persistent disk on /data, or the players are lost with the container.
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD ["node", "-e", "fetch('http://127.0.0.1:8080/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server/src/main.ts"]
