#!/bin/bash
# Publish frontend/dist -> /var/www/alparta-meet (nginx running as www-data cannot read the app directory). Run after every build.
set -e
APP_DIR=${APP_DIR:-/opt/alparta-meet}
SRC=$APP_DIR/frontend/dist/
[ -f "$SRC/index.html" ] || { echo "missing $SRC/index.html"; exit 1; }
rsync -a --delete "$SRC" /var/www/alparta-meet/
chown -R www-data:www-data /var/www/alparta-meet
echo "ok $(date -Is)"
