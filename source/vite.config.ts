import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';

const VIRTUAL_ID = 'virtual:aegis-assets';
const RESOLVED_ID = '\0aegis-assets';
const assetRoot = join(process.cwd(), 'public', 'assets');
const mime: Record<string, string> = {
  '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function collectAssets(dir = assetRoot): string[] {
  try {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? collectAssets(path) : [path];
    });
  } catch {
    return [];
  }
}

function embeddedAssets(): Plugin {
  return {
    name: 'aegis-embedded-assets',
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
    },
    load(id) {
      if (id !== RESOLVED_ID) return;
      const entries = collectAssets()
        .filter((path) => mime[extname(path).toLowerCase()])
        .map((path) => {
          const key = relative(join(process.cwd(), 'public'), path).split(sep).join('/');
          const source = this.meta.watchMode
            ? `/${key}`
            : `data:${mime[extname(path).toLowerCase()]};base64,${readFileSync(path).toString('base64')}`;
          return [key, source];
        });
      return `export const ASSET_SOURCES = ${JSON.stringify(Object.fromEntries(entries))};`;
    },
  };
}

export default defineConfig({
  plugins: [embeddedAssets(), viteSingleFile()],
  base: './',
  build: {
    target: 'es2022',
    cssCodeSplit: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    chunkSizeWarningLimit: 4096,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
