# Contributing to CODEWRKS Trace

Thank you for your interest in contributing to **CODEWRKS Trace** (`@codewrks/trace`), maintained by **Luke Mawdsley trading as CODEWRKS Technologies**.

## Clean-Room & Licensing Policy

- All contributions must be original work licensed under the repository's **MIT** licence (`LICENSE`).
- Do not submit proprietary code, third-party code with incompatible licences, or credentials/secrets.

## Local Development

```bash
npm install
npm run typecheck
npm run build
npm run test:unit
npm run bench
```

## Pull Request Checklist

1. Run `npm run typecheck`, `npm run build`, and `npm run test:unit` before opening a PR.
2. Preserve protocol transparency (`stdout` must never contain Trace diagnostic output in `stdio` mode).
3. Maintain loopback-only binding, per-session token authentication, and secret redaction invariants.
4. Update `CHANGELOG.md` and relevant documentation for user-facing changes.
