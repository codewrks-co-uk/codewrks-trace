# Third-Party Software Notices

`CODEWRKS Trace` (`@codewrks/trace`) is published by **CODEWRKS Technologies** and maintained by **Luke Mawdsley trading as CODEWRKS Technologies**.

This document preserves copyright attributions and full licence texts for all runtime and bundled frontend third-party components distributed with `@codewrks/trace`.

---

## 1. Runtime Dependencies

### `ws` (`^8.18.0`)
- **Licence:** MIT
- **Repository:** `https://github.com/websockets/ws`
- **Copyright:**
  - Copyright (c) 2011 Einar Otto Stangvik `<einaros@gmail.com>`
  - Copyright (c) 2013 Arnout Kazemier and contributors
  - Copyright (c) 2016 Luigi Pinca and contributors

```text
The MIT License (MIT)

Copyright (c) 2011 Einar Otto Stangvik <einaros@gmail.com>
Copyright (c) 2013 Arnout Kazemier and contributors
Copyright (c) 2016 Luigi Pinca and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

---

## 2. Distributed Bundled Frontend Dependencies (`dist/ui/`)

### `react` (`^19.0.0`), `react-dom` (`^19.0.0`), and `scheduler` (`^0.25.0`)
- **Licence:** MIT
- **Repository:** `https://github.com/facebook/react`
- **Copyright:** Copyright (c) Meta Platforms, Inc. and affiliates.

```text
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### `tailwindcss` (`^4.1.0` — compiled utility CSS output)
- **Licence:** MIT
- **Repository:** `https://github.com/tailwindlabs/tailwindcss`
- **Copyright:** Copyright (c) Tailwind Labs, Inc.

```text
MIT License

Copyright (c) Tailwind Labs, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## 3. Non-Distributed Build-Time Tooling (`devDependencies`)

Reviewed via `license-guard.config.json` and used exclusively during local/CI compilation (excluded from the published `@codewrks/trace` npm tarball):
- `typescript` (`Apache-2.0`), `vite` (`MIT`), `@vitejs/plugin-react` (`MIT`), `tsx` (`MIT`), `@types/*` (`MIT`)
- `lightningcss` & platform binaries (`MPL-2.0`, unmodified CSS build compiler, not distributed)
- `caniuse-lite` (`CC-BY-4.0`, build-time browser compatibility data, not distributed)
