FROM node:22-alpine
LABEL org.opencontainers.image.title="ptt-radio-signal"
LABEL org.opencontainers.image.description="PTT-Radio WebSocket signaling server"

ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY src ./src

USER node
EXPOSE 3001
CMD ["node", "src/index.js"]
