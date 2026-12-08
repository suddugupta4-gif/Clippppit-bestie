import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

const ROOT_DIR = import.meta.dirname;

function resolveOnnxRuntimeWebVersion(): string {
  try {
    const pkgPath = path.resolve(
      ROOT_DIR,
      'node_modules/onnxruntime-web/package.json',
    );
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as {
      version?: string;
    };
    if (pkg.version) return pkg.version;
  } catch {
    // Fallback to installed transformers.js onnxruntime-web version
  }
  return '1.31.0-dev.20260914-8d85527a0';
}

/**
 * Prevents Vite from bundling onnxruntime-web's 25.6 MiB `.wasm` binary into
 * `dist/assets/` (which exceeds Cloudflare Workers / Pages 25 MiB per-file limit).
 * `@huggingface/transformers` already loads the matching ONNX Runtime WASM from
 * jsDelivr CDN at runtime; this rewrites the fallback `new URL("ort-wasm-...wasm", import.meta.url)`
 * references to the exact same jsDelivr CDN URL before Vite's static asset pass.
 */
function externalizeOnnxWasmToCdn(): Plugin {
  const ortVersion = resolveOnnxRuntimeWebVersion();
  const cdnBase = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ortVersion}/dist/`;
  const ortWasmUrlPattern =
    /new\s+URL\(\s*(['"])(ort-wasm-simd-threaded[^'"]*\.wasm)\1\s*,\s*import\.meta\.url\s*\)/g;

  return {
    name: 'externalize-onnx-wasm-to-cdn',
    enforce: 'pre',
    transform(code, id) {
      if (
        !id.includes('onnxruntime-web') &&
        !id.includes('@huggingface/transformers')
      ) {
        return null;
      }
      if (!code.includes('ort-wasm-simd-threaded') || !code.includes('new URL(')) {
        return null;
      }
      const transformed = code.replace(
        ortWasmUrlPattern,
        (_match, _quote, wasmFile: string) =>
          `new URL(${JSON.stringify(`${cdnBase}${wasmFile}`)})`,
      );
      if (transformed === code) return null;
      return {code: transformed, map: null};
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      externalizeOnnxWasmToCdn(),
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    worker: {
      format: 'es' as const,
      plugins: () => [externalizeOnnxWasmToCdn()],
    },
    resolve: {
      alias: {
        '@': path.resolve(ROOT_DIR, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
