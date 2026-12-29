# One image for the shop server or the cloud viewer. The shop's own computer does not
# need Docker: see README, "Install on the shop computer".
FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci
COPY . .
RUN npm run build && mkdir -p /data && chown -R node:node /data /app/.next
USER node
ENV HOST=0.0.0.0 PORT=3000 POS_DATA_DIR=/data
VOLUME /data
EXPOSE 3000
CMD ["node", "scripts/run.mjs"]
