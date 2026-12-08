#!/usr/bin/env bash
# Build Rythmik and publish it to rythmik.nebras.space.
# Usage (from the repo root, Git Bash or Linux):  bash deploy/deploy.sh <ssh-host>
# <ssh-host> is an alias from ~/.ssh/config that logs in as root on the VPS.
# The DNS record rythmik.nebras.space -> the VPS must exist before the first run.
set -euo pipefail

HOST="${1:?usage: bash deploy/deploy.sh <ssh-host>}"
DOMAIN="rythmik.nebras.space"
ROOT="/var/www/$DOMAIN"

cd "$(dirname "$0")/.."
[ -f .env ] || echo "VITE_SITE_URL=https://$DOMAIN" > .env

npm ci
npm test -- --no-file-parallelism
npm run build

tar -czf /tmp/rythmik-dist.tgz -C dist .
scp /tmp/rythmik-dist.tgz deploy/nginx.conf deploy/headers.conf "$HOST:/tmp/"

ssh "$HOST" bash -s <<EOF
set -euo pipefail
mkdir -p "$ROOT.new" /var/log/rythmik
tar -xzf /tmp/rythmik-dist.tgz -C "$ROOT.new"
rm -rf "$ROOT.old"
[ -d "$ROOT" ] && mv "$ROOT" "$ROOT.old"
mv "$ROOT.new" "$ROOT"
chown -R www-data:www-data "$ROOT"

first_run=0
[ -f /etc/nginx/sites-available/rythmik ] || first_run=1
install -m 644 /tmp/headers.conf /etc/nginx/snippets/rythmik-headers.conf
# Keep the HTTPS lines certbot added on later runs: only install the file the first time.
if [ "\$first_run" = 1 ]; then
  install -m 644 /tmp/nginx.conf /etc/nginx/sites-available/rythmik
  ln -sf /etc/nginx/sites-available/rythmik /etc/nginx/sites-enabled/rythmik
fi
nginx -t
systemctl reload nginx
if [ "\$first_run" = 1 ]; then
  certbot --nginx -d "$DOMAIN" --non-interactive --redirect || \
    echo "certbot failed: the site is up on http only. Check the DNS record, then run: certbot --nginx -d $DOMAIN"
fi
rm -f /tmp/rythmik-dist.tgz /tmp/nginx.conf /tmp/headers.conf
EOF

rm -f /tmp/rythmik-dist.tgz
echo "Deployed: https://$DOMAIN"
