FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
RUN npm ci
COPY backend backend
COPY frontend frontend
RUN npm run build && npm prune --omit=dev && mkdir -p /app/backend/node_modules

FROM node:22-bookworm-slim AS piper
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
RUN set -eu; \
    case "$TARGETARCH" in amd64) piper_arch=x86_64 ;; arm64) piper_arch=aarch64 ;; *) exit 1 ;; esac; \
    curl -fsSL --retry 3 --max-time 120 \
      "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_$piper_arch.tar.gz" -o /tmp/piper.tar.gz; \
    tar -xzf /tmp/piper.tar.gz -C /opt; \
    voice_url=https://huggingface.co/rhasspy/piper-voices/resolve/bae641dcb5a608cff81ccaf7ff018baaca1a33e1/en/en_US/ljspeech/medium; \
    cd /opt/piper; \
    for file in en_US-ljspeech-medium.onnx en_US-ljspeech-medium.onnx.json MODEL_CARD; do \
      curl -fsSL --retry 3 --max-time 120 "$voice_url/$file" -o "$file"; \
    done; \
    printf '%s\n' \
      '6f52a751e2349abe7a76735eb09dc1875298c77ea2342ffd2fef79ff81b87f22  en_US-ljspeech-medium.onnx' \
      '141d612cc0a95ed7efc1ca936b845c2364967f2e9217c5dbfcf69fc4d6c65860  en_US-ljspeech-medium.onnx.json' \
      | sha256sum -c -; \
    printf '%s\n' 'Product narration check.' | ./piper --model en_US-ljspeech-medium.onnx --output_file /tmp/piper-check.wav; \
    test -s /tmp/piper-check.wav

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates espeak-ng ffmpeg fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 CAPTION_FONT="DejaVu Sans" TTS_PROVIDER=elevenlabs \
    PIPER_EXECUTABLE=/opt/piper/piper PIPER_MODEL_PATH=/opt/piper/en_US-ljspeech-medium.onnx ESPEAK_NG_PATH=/usr/bin/espeak-ng
WORKDIR /app/backend
COPY --from=piper /opt/piper /opt/piper
COPY --from=build --chown=node:node /app/node_modules /app/node_modules
COPY --from=build --chown=node:node /app/backend/dist ./dist
COPY --from=build --chown=node:node /app/backend/node_modules ./node_modules
COPY --from=build --chown=node:node /app/backend/package.json ./package.json
COPY --from=build --chown=node:node /app/frontend/dist /app/frontend/dist
RUN mkdir -p /app/backend/media && chown node:node /app/backend/media
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
