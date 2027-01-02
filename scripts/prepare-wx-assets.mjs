import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = process.cwd();
const DIST_WX = path.join(ROOT, 'dist-wx');
const WX_PROJECT = path.join(ROOT, 'wx-project');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyRecursive(src, dst) {
  ensureDir(dst);
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

function dirSizeBytes(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += dirSizeBytes(p);
    } else {
      total += fs.statSync(p).size;
    }
  }
  return total;
}

// 1. Copy wx-project config & openDataContext into dist-wx
copyRecursive(WX_PROJECT, DIST_WX);

// 2. Prepare subpackages/physics with Brotli-compressed Rapier2D WASM (.wasm.br)
const physDir = path.join(DIST_WX, 'subpackages', 'physics');
ensureDir(physDir);
const rapierWasmSrc = path.join(
  ROOT,
  'node_modules',
  '@dimforge',
  'rapier2d-compat',
  'rapier_wasm2d_bg.wasm',
);
const wasmBuf = fs.readFileSync(rapierWasmSrc);
const wasmBr = zlib.brotliCompressSync(wasmBuf, {
  params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
});
fs.writeFileSync(path.join(physDir, 'rapier_wasm2d_bg.wasm.br'), wasmBr);
fs.writeFileSync(path.join(physDir, 'game.js'), '// Physics subpackage entry\n');

// 3. Prepare subpackages/assets with ONLY required 3D models (renamed .glb -> .glb.bin for WeChat whitelist) & textures
const assetsModelsDir = path.join(DIST_WX, 'subpackages', 'assets', 'models');
const assetsTexDir = path.join(DIST_WX, 'subpackages', 'assets', 'textures');
ensureDir(assetsModelsDir);
ensureDir(assetsTexDir);

const REQUIRED_MODELS = [
  'cabinet.glb',
  'pin_unit.glb',
  'plunger.glb',
  'button_unit.glb',
  'hands.glb',
];
for (const model of REQUIRED_MODELS) {
  const src = path.join(ROOT, 'public', 'models', model);
  const dst = path.join(assetsModelsDir, `${model}.bin`);
  fs.copyFileSync(src, dst);
}

const REQUIRED_TEXTURES = ['playfield_d2.jpg', 'cabinet_ao.png', 'card_icon.png'];
for (const tex of REQUIRED_TEXTURES) {
  const src = path.join(ROOT, 'public', 'textures', tex);
  const dst = path.join(assetsTexDir, tex);
  fs.copyFileSync(src, dst);
}
fs.writeFileSync(
  path.join(DIST_WX, 'subpackages', 'assets', 'game.js'),
  '// Assets subpackage entry\n',
);

// 4. Report package sizes & verify WeChat 4MB main / 20MB total limits
const totalBytes = dirSizeBytes(DIST_WX);
const subBytes = dirSizeBytes(path.join(DIST_WX, 'subpackages'));
const mainBytes = totalBytes - subBytes;
const mb = (b) => `${(b / (1024 * 1024)).toFixed(2)} MB`;

console.log('=== WeChat Mini Game Package Report (dist-wx) ===');
console.log(`Main package : ${mb(mainBytes)} (limit 4.00 MB)`);
console.log(`Subpackages  : ${mb(subBytes)} (physics wasm.br: ${(wasmBr.length / 1024).toFixed(1)} KB)`);
console.log(`Total package: ${mb(totalBytes)} (limit 20.00 MB)`);

if (mainBytes > 4 * 1024 * 1024) {
  console.error('ERROR: Main package exceeds WeChat 4 MB limit!');
  process.exit(1);
}
if (totalBytes > 20 * 1024 * 1024) {
  console.error('ERROR: Total package exceeds WeChat 20 MB limit!');
  process.exit(1);
}
