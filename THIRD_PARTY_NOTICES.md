# Third-Party Software Notices

`CODEWRKS Trace` (`@codewrks/trace`) is published by **CODEWRKS Technologies** and maintained by **Luke Mawdsley trading as CODEWRKS Technologies**.

## Runtime Dependencies
- **`ws` (`^8.18.0`)** — WebSocket client and server for Node.js.
  - **Licence:** MIT
  - **Copyright:** Copyright (c) 2011 Einar Otto Stangvik <einaros@gmail.com>; Copyright (c) 2013 Arnout Kazemier and contributors; Copyright (c) 2016 Luigi Pinca and contributors.

## Bundled Frontend Dependencies (`dist/ui/`)
The following MIT-licensed libraries are compiled and bundled into `dist/ui/assets/` at build time:
- **`react` (`^19.0.0`) & `react-dom` (`^19.0.0`)** — MIT Licence, Copyright (c) Meta Platforms, Inc. and affiliates.
- **`scheduler` (`^0.25.0`, transitive via `react-dom`)** — MIT Licence, Copyright (c) Meta Platforms, Inc. and affiliates.
- **`tailwindcss` (`^4.1.0`, generated CSS output)** — MIT Licence, Copyright (c) Tailwind Labs, Inc.

## Build-Time-Only Tooling (Not Distributed)
Used during local/CI compilation and bundling only (`devDependencies`):
- **`typescript` (`^5.7.2`)** — Apache-2.0
- **`vite` (`^6.0.0`)**, **`@vitejs/plugin-react` (`^4.3.4`)**, **`tsx` (`^4.19.2`)**, **`@types/node`**, **`@types/react`**, **`@types/react-dom`**, **`@types/ws`** — MIT
- **`lightningcss` (`^1.33.0`, via `@tailwindcss/vite`)** — MPL-2.0 (unmodified build tool, not distributed)
- **`caniuse-lite` (`^1.0.30001835`, via `@tailwindcss/vite`)** — CC-BY-4.0 (build-time browser compatibility data, not distributed)
