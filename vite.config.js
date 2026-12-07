// Vite configuration
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig } from 'vite';

function folderBytes(dir) {
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    total += entry.isDirectory() ? folderBytes(full) : statSync(full).size;
  }
  return total;
}

// Excludes large offline .pmtiles packs from dist/ so the APK stays lightweight
// (packs are downloaded on demand at runtime).
function pruneLargePacks() {
  return {
    name: 'prune-large-packs',
    apply: 'build',
    closeBundle() {
      const distPacksDir = resolve('dist/packs');
      if (existsSync(distPacksDir)) {
        for (const name of readdirSync(distPacksDir)) {
          if (name.endsWith('.pmtiles') || name === 'atm-TEST.json') {
            rmSync(join(distPacksDir, name), { force: true });
          }
        }
      }
      const distMb = folderBytes(resolve('dist')) / (1024 * 1024);
      console.log(`[build] dist/ total size: ${distMb.toFixed(1)} MB`);
      if (distMb > 100) {
        console.warn(`[build] WARNING: dist/ exceeds 100 MB (${distMb.toFixed(1)} MB)`);
      }
    },
  };
}

export default defineConfig({
  // Don't pre-bundle maplibre-gl: it finds its worker file via
  // import.meta.url, which breaks if Vite moves it into .vite/deps.
  optimizeDeps: {
    exclude: ['maplibre-gl'],
  },
  plugins: [pruneLargePacks()],
  // Keep Vitest scoped to unit tests so Playwright E2E specs run separately.
  test: {
    include: ['src/**/*.test.js'],
  },
});
