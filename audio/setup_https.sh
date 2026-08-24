#!/usr/bin/env bash
# One-time HTTPS setup for the Word Stamper.
#
# Uses the nginx already installed on this server as a front door, so nothing
# that is currently running on port 80 is disturbed. nginx terminates TLS on
# 443 and forwards to the Python app, which keeps listening on plain HTTP
# locally exactly as it does today.
#
# Why bother: browsers only expose the WebCodecs API on a secure origin, and
# that is what the fast, frame-accurate 4K video export needs. Over plain HTTP
# the app silently falls back to real-time recording.
#
#   sudo bash setup_https.sh <hostname> <email>
#   sudo bash setup_https.sh 5.9.231.70.sslip.io you@example.com
#
# Pass "none" as the email to register without one.
set -euo pipefail

HOST="${1:-}"
EMAIL="${2:-}"
APP_PORT="${3:-8090}"
SITE=/etc/nginx/sites-available/stamper

die() { echo "ERROR: $*" >&2; exit 1; }
say() { echo; echo "==> $*"; }

[ -n "$HOST" ]  || die "give the hostname, e.g. 5.9.231.70.sslip.io"
[ -n "$EMAIL" ] || die "give an email for Let's Encrypt (or 'none')"
[ "$(id -u)" = 0 ] || die "run with sudo"

say "Checking the ground before changing anything"
command -v nginx >/dev/null || die "nginx is not installed"
systemctl is-active --quiet nginx || die "nginx is not running"
echo "  nginx: $(nginx -v 2>&1)"

curl -fsS -m 5 -o /dev/null "http://127.0.0.1:${APP_PORT}/login" \
  || die "the app is not answering on 127.0.0.1:${APP_PORT} — start it first (pm2 list)"
echo "  app on ${APP_PORT}: responding"

MYIP="$(curl -fsS -m 10 https://api.ipify.org || true)"
DNSIP="$(getent hosts "$HOST" | awk '{print $1}' | head -1 || true)"
echo "  this server: ${MYIP:-unknown}   ${HOST} resolves to: ${DNSIP:-nothing}"
[ -n "$DNSIP" ] || die "$HOST does not resolve"
if [ -n "$MYIP" ] && [ "$MYIP" != "$DNSIP" ]; then
  die "$HOST points at $DNSIP but this server is $MYIP — Let's Encrypt would fail"
fi

if [ -e "$SITE" ]; then
  cp -a "$SITE" "${SITE}.bak.$(date +%s)"
  echo "  existing stamper site backed up"
fi

say "Writing the nginx site for $HOST"
cat > "$SITE" <<NGINX
server {
    listen 80;
    listen [::]:80;
    server_name ${HOST};

    # the AI auto-stamper POSTs the whole audio file as a data URL, which is
    # far over nginx's 1M default — without this, auto stamping fails
    client_max_body_size 512M;

    location / {
        proxy_pass http://127.0.0.1:${APP_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host              \$host;
        proxy_set_header X-Real-IP         \$remote_addr;
        proxy_set_header X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;

        # separating vocals and aligning takes minutes; do not cut it off
        proxy_connect_timeout 60s;
        proxy_send_timeout    3600s;
        proxy_read_timeout    3600s;
        proxy_buffering off;
    }
}
NGINX

ln -sf "$SITE" /etc/nginx/sites-enabled/stamper
nginx -t || die "nginx config test failed — nothing has been reloaded"
systemctl reload nginx
echo "  nginx reloaded"

curl -fsS -m 8 -o /dev/null -H "Host: ${HOST}" "http://127.0.0.1/login" \
  || die "the proxy is not reaching the app yet"
echo "  proxy reaches the app"

say "Getting the certificate"
if ! command -v certbot >/dev/null || ! [ -d /usr/lib/python3/dist-packages/certbot_nginx ]; then
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq certbot python3-certbot-nginx
fi

if [ "$EMAIL" = none ]; then
  MAILARG=(--register-unsafely-without-email)
else
  MAILARG=(-m "$EMAIL")
fi
certbot --nginx -d "$HOST" --agree-tos --non-interactive --redirect "${MAILARG[@]}"

say "Checking the result"
sleep 2
CODE="$(curl -s -m 15 -o /dev/null -w '%{http_code}' "https://${HOST}/login" || echo 000)"
echo "  https://${HOST}/login -> ${CODE}"
[ "$CODE" = 200 ] || die "HTTPS did not come up cleanly (got ${CODE}) — see: journalctl -u nginx -n 50"

certbot renew --dry-run >/dev/null 2>&1 \
  && echo "  automatic renewal: working" \
  || echo "  NOTE: renewal dry-run failed — check 'certbot renew --dry-run'"

cat <<DONE

Done.

  Use this address from now on:   https://${HOST}
  The old http://<ip>:${APP_PORT} still works; close it once everyone has moved:
      ufw deny ${APP_PORT}

What this bought you: the address is now a secure origin, so the fast
frame-accurate video export switches on by itself — 4K at a true 60 fps, and
AAC audio that plays in QuickTime and iMovie. Nothing in the app needs changing.

To undo everything:
  rm -f /etc/nginx/sites-enabled/stamper
  nginx -t && systemctl reload nginx
DONE
