#!/usr/bin/env bash
# Build Rythmik and publish it to rythmik.nebras.space, with its stats page.
# Usage (from the repo root, Git Bash or Linux):  bash deploy/deploy.sh <ssh-host>
# <ssh-host> is an alias from ~/.ssh/config that logs in as root on the VPS.
# The DNS record rythmik.nebras.space -> the VPS must exist before the first run.
# The stats page key lives in ~/.rythmik-admin-key.txt on this PC (made on first run)
# and in /etc/nginx/conf.d/rythmik-stats.conf on the server; never in this repo.
set -euo pipefail

HOST="${1:?usage: bash deploy/deploy.sh <ssh-host>}"
DOMAIN="rythmik.nebras.space"
ROOT="/var/www/$DOMAIN"
KEYFILE="$HOME/.rythmik-admin-key.txt"

cd "$(dirname "$0")/.."
[ -f .env ] || echo "VITE_SITE_URL=https://$DOMAIN" > .env

npm ci
npm test -- --no-file-parallelism
npm run build

tar -czf /tmp/rythmik-dist.tgz -C dist .
tar -czf /tmp/rythmik-stats.tgz -C deploy/stats .
scp /tmp/rythmik-dist.tgz /tmp/rythmik-stats.tgz deploy/nginx.conf deploy/headers.conf "$HOST:/tmp/"

# Stats page key: made once on this PC, sent once to the server through stdin.
if ! ssh "$HOST" test -f /etc/nginx/conf.d/rythmik-stats.conf; then
  [ -s "$KEYFILE" ] || (umask 077; openssl rand -hex 24 > "$KEYFILE")
  key="$(tr -d '\r\n' < "$KEYFILE")"
  printf '%s\n' \
    'limit_req_zone $binary_remote_addr zone=rk_admin:1m rate=20r/m;' \
    'limit_req_zone $binary_remote_addr zone=rk_events:1m rate=60r/m;' \
    'map $http_authorization $rk_admin_ok {' \
    '    default 0;' \
    "    \"~^Bearer $key\$\" 1;" \
    '}' \
    | ssh "$HOST" 'umask 077; cat > /etc/nginx/conf.d/rythmik-stats.conf'
  unset key
fi

ssh "$HOST" bash -s <<EOF
set -euo pipefail
mkdir -p "$ROOT.new" /var/log/rythmik
tar -xzf /tmp/rythmik-dist.tgz -C "$ROOT.new"
rm -rf "$ROOT.old"
[ -d "$ROOT" ] && mv "$ROOT" "$ROOT.old"
mv "$ROOT.new" "$ROOT"
chown -R www-data:www-data "$ROOT"

mkdir -p /opt/rythmik-stats /var/lib/rythmik
tar -xzf /tmp/rythmik-stats.tgz -C /opt/rythmik-stats
chmod 644 /opt/rythmik-stats/*
install -m 644 /opt/rythmik-stats/nginx-stats.conf /etc/nginx/snippets/rythmik-stats.conf
install -m 644 /opt/rythmik-stats/admin-headers.conf /etc/nginx/snippets/rythmik-admin-headers.conf
install -m 644 /opt/rythmik-stats/logrotate /etc/logrotate.d/rythmik
echo '*/5 * * * * root /usr/bin/python3 /opt/rythmik-stats/stats.py' > /etc/cron.d/rythmik-stats
chmod 644 /etc/cron.d/rythmik-stats

first_run=0
[ -f /etc/nginx/sites-available/rythmik ] || first_run=1
install -m 644 /tmp/headers.conf /etc/nginx/snippets/rythmik-headers.conf
# Keep the HTTPS lines certbot added on later runs: only install the file the first time.
if [ "\$first_run" = 1 ]; then
  install -m 644 /tmp/nginx.conf /etc/nginx/sites-available/rythmik
  ln -sf /etc/nginx/sites-available/rythmik /etc/nginx/sites-enabled/rythmik
fi
# Sites set up before the stats page get its include after their root line.
cp /etc/nginx/sites-available/rythmik /tmp/rythmik-site.bak
grep -q rythmik-stats.conf /etc/nginx/sites-available/rythmik || \
  sed -i "\\|root $ROOT;|a\\    include /etc/nginx/snippets/rythmik-stats.conf;" /etc/nginx/sites-available/rythmik
# The server hosts other sites: never leave a config behind that nginx rejects.
if ! nginx -t; then
  cp /tmp/rythmik-site.bak /etc/nginx/sites-available/rythmik
  nginx -t && echo "nginx rejected the new config: the site config was put back, nothing reloaded." >&2
  exit 1
fi
rm -f /tmp/rythmik-site.bak
systemctl reload nginx
if [ "\$first_run" = 1 ]; then
  certbot --nginx --cert-name "$DOMAIN" -d "$DOMAIN" --non-interactive --redirect || \
    echo "certbot failed: the site is up on http only. Check the DNS record, then run: certbot --nginx -d $DOMAIN"
fi
/usr/bin/python3 /opt/rythmik-stats/stats.py
rm -f /tmp/rythmik-dist.tgz /tmp/rythmik-stats.tgz /tmp/nginx.conf /tmp/headers.conf
EOF

rm -f /tmp/rythmik-dist.tgz /tmp/rythmik-stats.tgz
echo "Deployed: https://$DOMAIN (stats: https://$DOMAIN/admin/, key in $KEYFILE)"
