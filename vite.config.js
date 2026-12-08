import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import { siteMetaPlugin } from './scripts/site-meta.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const page = (path) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, 'VITE_');
  return {
    base: './',
    server: { port: 5173, strictPort: true },
    plugins: [siteMetaPlugin(env.VITE_SITE_URL)],
    build: {
      modulePreload: { polyfill: false },
      rollupOptions: {
        input: { main: page('./index.html'), studio: page('./studio/index.html') },
      },
    },
    test: { environment: 'node', include: ['tests/**/*.test.js'] },
  };
});
