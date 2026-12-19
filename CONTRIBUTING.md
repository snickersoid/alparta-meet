# Contributing

Thanks for your interest in alparta-meet.

## Setup

```
npm install
cp .env.example .env
node src/server.js
cd frontend && npm install && npm run build
node test/smoke.js
```

## Workflow

1. Create a branch from `main` named `feature/<topic>` or `fix/<topic>`.
2. Keep commits small and atomic. Use conventional commit subjects in English: `feat:`, `fix:`, `docs:`, `chore:`, `ci:`, `refactor:`, `test:`.
3. Run `node test/smoke.js` before pushing.
4. Never commit credentials, databases or personal data. Secrets are scanned with gitleaks on every push.
5. Finished branches are merged into `main` with a merge commit.

## Code style

- Backend: Node.js, ES modules, no unused dependencies.
- Frontend: TypeScript with Preact; keep the embeddable `widget.js` small.
- Comments and documentation are written in English.
