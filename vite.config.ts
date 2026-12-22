import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  root: path.resolve(import.meta.dirname, 'ui'),
  plugins: [react(), tailwindcss()],
  esbuild: {
    legalComments: 'inline',
  },
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/ui'),
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        banner:
          '/*! CODEWRKS Trace UI (MIT) | Bundles React, React DOM & Scheduler (MIT, Copyright (c) Meta Platforms, Inc. and affiliates). See THIRD_PARTY_NOTICES.md */',
      },
    },
  },
});
