# Only what each stage needs is copied in, so no real data near the repo can end up in the image (ADR 0003).
FROM node:22-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY vite.config.ts ./
COPY src/web ./src/web
COPY src/shared ./src/shared
RUN npm run build

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY migrations ./migrations
COPY src/server ./src/server
COPY src/shared ./src/shared
COPY --from=web /app/dist/web ./dist/web
USER node
EXPOSE 3000
# Node runs the TypeScript sources directly (type stripping), so the server needs no build step.
CMD ["node", "src/server/main.ts"]
