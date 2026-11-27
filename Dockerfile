# Haldo: zero npm dependencies, but ffmpeg is needed to burn watermarks into design/video previews.
FROM node:22-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY . .

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/var/data
EXPOSE 3000

CMD ["node", "server.js"]
