import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface LoadedPachinkoAssets {
  cabinet: GLTF;
  pinUnit: GLTF;
  plunger: GLTF;
  buttonUnit: GLTF;
  hands: GLTF;
  playfieldArt: THREE.Texture;
  cabinetAo: THREE.Texture;
}

let cachedAssetsPromise: Promise<LoadedPachinkoAssets> | null = null;

function loadTexture(
  loader: THREE.TextureLoader,
  url: string,
  options: { srgb: boolean; flipY?: boolean; channel?: number },
): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = options.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        if (options.flipY !== undefined) tex.flipY = options.flipY;
        if (options.channel !== undefined) tex.channel = options.channel;
        tex.anisotropy = 8;
        resolve(tex);
      },
      undefined,
      reject,
    );
  });
}

interface WxAssetApi {
  loadSubpackage?: (opts: {
    name: string;
    success?: () => void;
    fail?: (err: unknown) => void;
  }) => void;
  getFileSystemManager?: () => {
    readFile: (opts: {
      filePath: string;
      success: (res: { data: ArrayBuffer }) => void;
      fail: (err: unknown) => void;
    }) => void;
  };
  createImage?: () => HTMLImageElement;
}

function loadWxGlb(loader: GLTFLoader, wxApi: WxAssetApi, filePath: string): Promise<GLTF> {
  return new Promise((resolve, reject) => {
    const fs = wxApi.getFileSystemManager?.();
    if (!fs) {
      reject(new Error('wx.getFileSystemManager is unavailable'));
      return;
    }
    fs.readFile({
      filePath,
      success: (res) => {
        loader.parse(res.data, '', resolve, reject);
      },
      fail: reject,
    });
  });
}

function loadWxTexture(
  wxApi: WxAssetApi,
  filePath: string,
  options: { srgb: boolean; flipY?: boolean; channel?: number },
): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    if (!wxApi.createImage) {
      reject(new Error('wx.createImage is unavailable'));
      return;
    }
    const img = wxApi.createImage();
    img.onload = () => {
      const tex = new THREE.Texture(img);
      tex.colorSpace = options.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (options.flipY !== undefined) tex.flipY = options.flipY;
      if (options.channel !== undefined) tex.channel = options.channel;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      resolve(tex);
    };
    img.onerror = (err) => reject(err);
    img.src = filePath;
  });
}

export function loadPachinkoAssets(): Promise<LoadedPachinkoAssets> {
  if (!cachedAssetsPromise) {
    const gltfLoader = new GLTFLoader();
    const wxApi = (globalThis as unknown as { wx?: WxAssetApi }).wx;

    if (wxApi && typeof wxApi.getFileSystemManager === 'function') {
      const loadSubpkg = new Promise<void>((resolve, reject) => {
        if (typeof wxApi.loadSubpackage === 'function') {
          wxApi.loadSubpackage({ name: 'assets', success: () => resolve(), fail: reject });
        } else {
          resolve();
        }
      });

      cachedAssetsPromise = loadSubpkg.then(() =>
        Promise.all([
          loadWxGlb(gltfLoader, wxApi, 'subpackages/assets/models/cabinet.glb.bin'),
          loadWxGlb(gltfLoader, wxApi, 'subpackages/assets/models/pin_unit.glb.bin'),
          loadWxGlb(gltfLoader, wxApi, 'subpackages/assets/models/plunger.glb.bin'),
          loadWxGlb(gltfLoader, wxApi, 'subpackages/assets/models/button_unit.glb.bin'),
          loadWxGlb(gltfLoader, wxApi, 'subpackages/assets/models/hands.glb.bin'),
          loadWxTexture(wxApi, 'subpackages/assets/textures/playfield_d2.jpg', { srgb: true }),
          loadWxTexture(wxApi, 'subpackages/assets/textures/cabinet_ao.png', {
            srgb: false,
            flipY: false,
            channel: 1,
          }),
        ]).then(([cabinet, pinUnit, plunger, buttonUnit, hands, playfieldArt, cabinetAo]) => ({
          cabinet,
          pinUnit,
          plunger,
          buttonUnit,
          hands,
          playfieldArt,
          cabinetAo,
        })),
      );
    } else {
      const texLoader = new THREE.TextureLoader();
      const assetUrl = (relPath: string) => `${import.meta.env.BASE_URL}${relPath}`;

      cachedAssetsPromise = Promise.all([
        gltfLoader.loadAsync(assetUrl('models/cabinet.glb')),
        gltfLoader.loadAsync(assetUrl('models/pin_unit.glb')),
        gltfLoader.loadAsync(assetUrl('models/plunger.glb')),
        gltfLoader.loadAsync(assetUrl('models/button_unit.glb')),
        gltfLoader.loadAsync(assetUrl('models/hands.glb')),
        loadTexture(texLoader, assetUrl('textures/playfield_d2.jpg'), { srgb: true }),
        loadTexture(texLoader, assetUrl('textures/cabinet_ao.png'), {
          srgb: false,
          flipY: false,
          channel: 1,
        }),
      ]).then(([cabinet, pinUnit, plunger, buttonUnit, hands, playfieldArt, cabinetAo]) => ({
        cabinet,
        pinUnit,
        plunger,
        buttonUnit,
        hands,
        playfieldArt,
        cabinetAo,
      }));
    }
  }
  return cachedAssetsPromise;
}

/**
 * Generates a high-contrast automotive-studio dark HDRI reflection environment via PMREMGenerator.
 */
export function createIndustrialStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x040303);

  const addStrip = (
    w: number,
    h: number,
    pos: [number, number, number],
    rot: [number, number, number],
    colorHex: number,
    intensity: number,
  ) => {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(...pos);
    mesh.rotation.set(...rot);
    envScene.add(mesh);
  };

  addStrip(44, 3.6, [0, 26, 15], [Math.PI / 2, 0, 0], 0xfff3dd, 8.5);
  addStrip(32, 2.8, [0, 28, -11], [Math.PI / 2, 0, 0], 0xffe6bf, 6.2);
  addStrip(34, 3.2, [-34, 14, 4], [0, Math.PI / 2, 0], 0xffcc88, 3.6);
  addStrip(34, 3.2, [34, 14, 4], [0, -Math.PI / 2, 0], 0xffd7a3, 3.6);
  addStrip(42, 3.0, [0, 9, 36], [0, Math.PI, 0], 0xffdcb0, 2.4);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envTex = pmrem.fromScene(envScene, 0.015).texture;
  pmrem.dispose();
  return envTex;
}
