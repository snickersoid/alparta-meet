# ALPARTA Meet - infra

Reference deployment files for the booking service. Adjust paths and domains to your environment.

- nginx: `infra/nginx/meet.alparta.ru.conf` (copy to `/etc/nginx/sites-available/`). Serves the built frontend from `/var/www/alparta-meet` and proxies `/api/` to the backend upstream `meet_backend` (default `127.0.0.1:3471`; change it with `infra/scripts/set-backend-port.sh <port>`). `/widget.js` is served with CORS `*`, `/embed` allows framing only from ALPARTA sites, `/assets` is cached for 30 days, SPA fallback and gzip are enabled. TLS is expected to be managed by certbot.
- Frontend deploy: after each build (`cd frontend && npm run build`) run `infra/scripts/deploy-frontend.sh` (set `APP_DIR` if the repository is not in `/opt/alparta-meet`).
- Database backup: systemd `alparta-meet-backup.timer` runs `infra/scripts/backup-db.sh` daily (sqlite `.backup` + `integrity_check`, compressed, uploaded with rclone to `BACKUP_DEST`, 30 days retention). Required env: `BACKUP_DEST` (rclone destination), optional `APP_DIR`.
- Restore: fetch a backup file with rclone, decompress it, stop the backend and put the file at `data/meet.db`.
- Rollback of nginx: remove the symlink from `sites-enabled`, then `nginx -t && systemctl reload nginx`.
