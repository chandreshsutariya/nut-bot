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

# nginx reloads asynchronously: the old workers keep answering for a moment
# after systemctl returns, so poll instead of probing once
wait_200() {
  local url="$1" host="${2:-}" tries="${3:-24}" code=000 i
  for (( i = 0; i < tries; i++ )); do
    if [ -n "$host" ]; then
      code=$(curl -s -m 5 -o /dev/null -w '%{http_code}' -H "Host: $host" "$url" || echo 000)
    else
      code=$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$url" || echo 000)
    fi
    [ "$code" = 200 ] && return 0
    sleep 0.5
  done
  echo "  last status was $code" >&2
  return 1
}

[ -n "$HOST" ]  || die "give the hostname, e.g. 5.9.231.70.sslip.io"
[ -n "$EMAIL" ] || die "give an email for Let's Encrypt (or 'none')"
[ "$(id -u)" = 0 ] || die "run with sudo"

say "Checking the ground before changing anything"
command -v nginx >/dev/null || die "nginx is not installed"
systemctl is-active --quiet nginx || die "nginx is not running"
echo "  nginx: $(nginx -v 2>&1)"

wait_200 "http://127.0.0.1:${APP_PORT}/login" "" 10 \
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

wait_200 "http://127.0.0.1/login" "$HOST" \
  || die "the proxy is not reaching the app — check: nginx -T | grep -n '$HOST'"
echo "  proxy reaches the app"

say "Getting the certificate"

# A working certbot must actually run and expose the nginx plugin. The Ubuntu
# package often cannot: its pyOpenSSL is too old for the newer `cryptography`
# that pip-installed tools (torch, demucs, whisper) bring in system-wide, and
# it dies with "module 'lib' has no attribute X509_V_FLAG_NOTIFY_POLICY".
# Upgrading pyOpenSSL system-wide could break those tools, so fall back to a
# self-contained virtualenv that shares nothing with the system packages.
CERTBOT=""
certbot_works() {
  local exe="$1"
  "$exe" --version >/dev/null 2>&1 && "$exe" plugins 2>/dev/null | grep -qi nginx
}

if command -v certbot >/dev/null 2>&1 && certbot_works certbot; then
  CERTBOT=certbot
else
  if ! command -v certbot >/dev/null 2>&1; then
    apt-get update -qq
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq certbot python3-certbot-nginx || true
  fi
  if command -v certbot >/dev/null 2>&1 && certbot_works certbot; then
    CERTBOT=certbot
  fi
fi

if [ -z "$CERTBOT" ]; then
  echo "  the packaged certbot cannot run here — installing an isolated one in /opt/certbot"
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3-venv >/dev/null
  rm -rf /opt/certbot
  python3 -m venv /opt/certbot
  /opt/certbot/bin/pip install -q --upgrade pip setuptools wheel
  /opt/certbot/bin/pip install -q certbot certbot-nginx
  CERTBOT=/opt/certbot/bin/certbot
  certbot_works "$CERTBOT" || die "could not get a working certbot even in a venv"
  ln -sf /opt/certbot/bin/certbot /usr/local/bin/certbot
  # the packaged timer would run the broken binary — replace it
  systemctl disable --now certbot.timer >/dev/null 2>&1 || true
  cat > /etc/cron.d/certbot-venv <<'CRON'
0 3,15 * * * root /opt/certbot/bin/certbot renew -q --deploy-hook "systemctl reload nginx"
CRON
  echo "  renewal scheduled in /etc/cron.d/certbot-venv"
fi
echo "  using: $($CERTBOT --version 2>&1 | head -1)"

if [ "$EMAIL" = none ]; then
  MAILARG=(--register-unsafely-without-email)
else
  MAILARG=(-m "$EMAIL")
fi
"$CERTBOT" --nginx -d "$HOST" --agree-tos --non-interactive --redirect "${MAILARG[@]}"

say "Checking the result"
wait_200 "https://${HOST}/login" "" 30 \
  || die "HTTPS did not come up cleanly — see: journalctl -u nginx -n 50"
echo "  https://${HOST}/login -> 200"

"$CERTBOT" renew --dry-run >/dev/null 2>&1 \
  && echo "  automatic renewal: working" \
  || echo "  NOTE: renewal dry-run failed — check '$CERTBOT renew --dry-run'"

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
