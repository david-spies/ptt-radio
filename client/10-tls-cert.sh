#!/bin/sh
# Runs before nginx starts. Creates a self-signed certificate if none is mounted,
# so other machines on your network can open the radio over HTTPS.
set -eu
dir="${CERT_DIR:-/etc/nginx/certs}"
[ -s "$dir/tls.crt" ] && [ -s "$dir/tls.key" ] && exit 0

names="DNS:localhost,IP:127.0.0.1"
for host in $(echo "${TLS_HOSTS:-}" | tr ',' ' '); do
  case "$host" in
    *[!0-9.]*) names="$names,DNS:$host" ;;
    *)         names="$names,IP:$host" ;;
  esac
done

mkdir -p "$dir"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 825 \
  -subj "/CN=PTT-Radio" -addext "subjectAltName=$names" \
  -keyout "$dir/tls.key" -out "$dir/tls.crt" 2>/dev/null
echo "10-tls-cert.sh: created a self-signed certificate for $names"
