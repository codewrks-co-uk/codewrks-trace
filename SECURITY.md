# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `0.2.x` | Yes |
| `0.1.0` | No — upgrade (see below) |

## Reporting a Vulnerability

Please report suspected security vulnerabilities privately to **info@codewrks.co.uk** with:
- A clear description of the issue and potential impact.
- Minimal reproduction steps or proof-of-concept.
- Affected version (`@codewrks/trace` version and Node.js runtime).

Do not open public GitHub issues for undisclosed security vulnerabilities. We aim to acknowledge reports within 48 hours.

## Authentication Model

- The dashboard binds to `127.0.0.1` only and requires `Host` to be a loopback name with the exact bound port.
- CLI users authenticate with a per-session 256-bit token (`Authorization: Bearer` or `?token=`).
- The macOS demo app uses a single-use, 30-second launch code exchanged for an opaque, revocable session cookie (`HttpOnly; SameSite=Strict`, per-port name, 12 h expiry). Browsers scope cookies by host rather than port, so the cookie never carries the master token and is only honoured by the server that issued it.
- Cookie-authenticated state-changing requests require `X-Requested-With: codewrks-trace`; cookie-authenticated WebSockets require a matching `Origin`.
- Trace never terminates processes it did not start.

## Security Advisories

| ID | Affected | Fixed | Summary |
| :--- | :--- | :--- | :--- |
| [CW-TRACE-2026-001](docs/security/CW-TRACE-2026-001.md) | 0.1.0 | 0.2.0 | Dashboard session token could be written to client-captured stderr (low severity) |

If you ran v0.1.0 through an MCP client, upgrade to 0.2.0 and restart the client. Details and clean-up steps are in the advisory.
