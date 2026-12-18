import { readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// Root build script sets CODEVEMBER_BASE to /codevember-2026/NN/.
// Standalone dev/build uses '/'.
// Dev runs on http://localhost:51NN, NN this folder, and on the LAN. HTTPS=1 for https with a self-signed cert;
// a day that needs a secure context on a phone (WebGPU, AudioWorklet, the gyroscope) makes that its default here.
const https = !!process.env.HTTPS;
const here = dirname(fileURLToPath(import.meta.url));
const day = Number(basename(here));

// The reference photographs lie in process/ref, which is not in the repo. The dev server tells the page what is
// there (/__refs) and serves them from the root; a build knows nothing of them.
const refs: Plugin = {
  name: 'refs',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/__refs', (_req, res) => {
      let files: string[] = [];
      try {
        files = readdirSync(join(here, 'process/ref')).filter((f) => /\.(webp|png|jpe?g)$/i.test(f)).sort();
      } catch {
        // no folder, no references
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(files));
    });
  },
};

export default defineConfig({
  base: process.env.CODEVEMBER_BASE ?? '/',
  plugins: [refs, ...(https ? [basicSsl()] : [])],
  build: { target: 'esnext' },
  server: { host: true, port: day ? 5100 + day : 5173, strictPort: true },
});
