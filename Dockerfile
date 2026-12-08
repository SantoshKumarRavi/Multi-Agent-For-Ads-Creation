FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
RUN npm ci
COPY backend backend
COPY frontend frontend
RUN npm run build && npm prune --omit=dev && mkdir -p /app/backend/node_modules

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates espeak-ng ffmpeg fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 CAPTION_FONT="DejaVu Sans" TTS_PROVIDER=elevenlabs ESPEAK_NG_PATH=/usr/bin/espeak-ng
WORKDIR /app/backend
COPY --from=build --chown=node:node /app/node_modules /app/node_modules
COPY --from=build --chown=node:node /app/backend/dist ./dist
COPY --from=build --chown=node:node /app/backend/node_modules ./node_modules
COPY --from=build --chown=node:node /app/backend/package.json ./package.json
COPY --from=build --chown=node:node /app/frontend/dist /app/frontend/dist
RUN mkdir -p /app/backend/media && chown node:node /app/backend/media
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
