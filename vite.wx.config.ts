import { defineConfig, type Plugin } from 'vite';

/**
 * Strips the 1.43 MB embedded base64 WASM literal inside @dimforge/rapier2d-compat
 * during WeChat Mini Game builds, because WeChat loads `subpackages/physics/rapier_wasm2d_bg.wasm.br`
 * via `WXWebAssembly.instantiate`.
 */
function stripRapierInlineWasmPlugin(): Plugin {
  return {
    name: 'strip-rapier-inline-wasm',
    transform(code, id) {
      if (id.includes('rapier2d-compat') && code.includes('AGFzbQEAAAAB')) {
        // Replace the huge base64 WASM string literal with empty string
        const replaced = code.replace(/"AGFzbQEAAAAB[A-Za-z0-9+/=]+"/g, '""');
        return { code: replaced, map: null };
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [stripRapierInlineWasmPlugin()],
  publicDir: false,
  build: {
    outDir: 'dist-wx',
    emptyOutDir: true,
    target: 'es2018',
    minify: 'esbuild',
    lib: {
      entry: 'src/wx/game.ts',
      name: 'HappyPachinkoWx',
      formats: ['iife'],
      fileName: () => 'game.js',
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});
