FROM node:22-bookworm-slim

# ffmpeg does the real work: video/GIF -> animated WebP + Ogg Opus
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src

ENV NODE_ENV=production
ENV STICKER_SPEED=fast
ENV MAX_CONCURRENT=1
EXPOSE 10000

CMD ["node", "src/index.js"]
