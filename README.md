# alparta-meet

ALPARTA Meet: a self-hosted call booking service (teams, schedules, slots, reminders, ICS files) with an embeddable widget. The UI is in Russian.

- Backend: Node.js, Fastify 4, SQLite (better-sqlite3), nodemailer
- Frontend: Vite + Preact + TypeScript; embeddable `widget.js`
- API contract: [docs/CONTRACT.md](docs/CONTRACT.md)

## Run

```
npm install
cp .env.example .env     # fill in
node src/server.js       # backend
cd frontend && npm install && npm run build
node test/smoke.js       # tests
```

On first start the admin credentials are written to `ADMIN_FILE` (default `data/admin-credentials.txt`). Deployment helpers live in `infra/` (`APP_DIR`, `BACKUP_DEST` variables).

## License

All rights reserved, see [LICENSE](LICENSE).
