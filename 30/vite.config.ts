import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

const https = !process.env.HTTP;
const day = Number(basename(dirname(fileURLToPath(import.meta.url))));

export default defineConfig({
  base: process.env.CODEVEMBER_BASE ?? '/',
  plugins: https ? [basicSsl()] : [],
  build: { target: 'esnext' },
  server: { host: true, port: day ? 5100 + day : 5173, strictPort: true },
});
