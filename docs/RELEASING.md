# Releasing CODEWRKS Trace

Maintainer checklist. Nothing here publishes automatically.

1. `npm ci && npm run typecheck && npm run build && npm run test:unit && npm run test:acceptance`
2. License Guard: `license-guard check` (runtime) and Release Diff: `release-diff inspect <tarball> --sha256 <hash>`
3. Push `main`; wait for hosted CI to pass on Node 20 and 22.
4. `git tag -a vX.Y.Z -m "CODEWRKS Trace vX.Y.Z" && git push origin vX.Y.Z`
5. `npm pack`, record `shasum -a 256`, create the GitHub Release attaching the tarball and checksum.
6. **npm (only with owner approval, after the `@codewrks` scope is owned and 2FA is enabled):**
   `npm publish --access public` from a clean checkout of the tag, then verify with `npx -y @codewrks/trace --version` in an empty directory.
7. Publish security advisories (if any) after the fixed release is available.

macOS app binaries are never distributed unless signed with a Developer ID certificate and notarised.
