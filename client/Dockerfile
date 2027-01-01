# ── Build stage ───────────────────────────────────────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ── Production image (Nginx) ──────────────────────────────────────────────────
FROM nginx:1.28-alpine
LABEL org.opencontainers.image.title="ptt-radio-client"
LABEL org.opencontainers.image.description="PTT-Radio web client"

RUN apk add --no-cache openssl
COPY 10-tls-cert.sh /docker-entrypoint.d/10-tls-cert.sh
RUN chmod +x /docker-entrypoint.d/10-tls-cert.sh
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80 443
