import type { HtmlTagDescriptor, PluginOption, ResolvedConfig } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import cesium from 'vite-plugin-cesium';
import { existsSync } from 'node:fs';
import { cp, readdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const base = process.env.VITE_BASE ?? '/';

/**
 * The Cesium plugin with two changes. It copies assets to <outDir>/<base>/cesium, but Pages serves the
 * build itself at <base>, so they are moved to <outDir>/cesium. And its script tag blocks the first
 * paint on five megabytes, so it is deferred: deferred scripts and modules still run in page order.
 */
function cesiumPlugin(): PluginOption {
  const plugin = cesium();
  const copy = plugin.closeBundle as unknown as (() => Promise<void>) | undefined;
  const tags = plugin.transformIndexHtml as unknown as () => HtmlTagDescriptor[];
  let dist = resolve('dist');

  plugin.configResolved = (config: ResolvedConfig) => {
    dist = resolve(config.root, config.build.outDir);
  };
  plugin.transformIndexHtml = () => tags.call(plugin).map((tag) =>
    tag.tag === 'script' ? { ...tag, attrs: { ...tag.attrs, defer: true } } : tag);
  plugin.closeBundle = async function relocate() {
    await copy?.call(this);
    const prefix = base.replace(/^\/+|\/+$/g, '');
    if (!prefix || prefix.startsWith('.')) return;
    const nested = resolve(dist, prefix, 'cesium');
    if (!existsSync(nested)) return;
    await cp(nested, resolve(dist, 'cesium'), { recursive: true });
    await rm(nested, { recursive: true, force: true });
    // Remove now-empty parents up to (not including) dist; never a non-empty one.
    let dir = nested;
    while ((dir = dirname(dir)) !== dist && dir.startsWith(dist)) {
      if ((await readdir(dir)).length > 0) break;
      await rm(dir, { recursive: true });
    }
  };
  return plugin;
}

/** Libraries change far less often than the app, so returning visitors keep them cached across releases. */
function vendorChunk(id: string): string | undefined {
  const name = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id.replace(/\\/g, '/'))?.[1];
  if (!name || id.endsWith('.css')) return undefined;
  return ['react', 'react-dom', 'scheduler'].includes(name) ? 'react' : 'vendor';
}

export default defineConfig({
  base,
  plugins: [react(), cesiumPlugin()],
  server: {
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
  build: {
    rollupOptions: { output: { manualChunks: vendorChunk } },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
  },
});
