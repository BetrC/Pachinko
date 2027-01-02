import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import type { BoardLayout } from '../config/boardLayout';
import { MACHINE_CONFIG, type BallMaterialKind } from '../config/machineConfig';
import type { EquippedSkins } from '../core/types';
import { createIndustrialStudioEnvironment, type LoadedPachinkoAssets } from './assetLoader';
import { BasketAndTray } from './basketAndTray';
import { HandsController } from './handsController';
import { JuiceEffects } from './juiceEffects';
import { PlayfieldMesh } from './playfieldMesh';

export type CameraMode = 'seated' | 'topdown';

export interface SceneManagerOptions {
  canvas?: HTMLCanvasElement;
  renderer?: THREE.WebGLRenderer;
  isWeChatMiniGame?: boolean;
  onPostRender?: (renderer: THREE.WebGLRenderer) => void;
}

export type InteractiveHit =
  | { kind: 'plunger' }
  | { kind: 'feeder' }
  | { kind: 'feed5' }
  | { kind: 'start' }
  | { kind: 'payoutTray' }
  | { kind: 'basket' };

// V3 Tall Slim Upright Cabinet — Desktop 16:9 Cinematic Seated Studio Perspective:
// Shows the ENTIRE upright cabinet (top neon crown -> 18.2cm LED tower -> 56cm playfield ->
// copper front deck -> protruding payout dish -> hands) flanked by studio desk props!
const SEATED_CAM_POS = new THREE.Vector3(0.0, 74.0, 126.0);
const SEATED_CAM_TARGET = new THREE.Vector3(0.0, 5.2, 4.0);

// Higher overhead inspection angle
const TOPDOWN_CAM_POS = new THREE.Vector3(0.0, 118.0, 56.0);
const TOPDOWN_CAM_TARGET = new THREE.Vector3(0.0, 1.0, 5.0);

export class SceneManager {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly machineGroup = new THREE.Group();
  public readonly playfield: PlayfieldMesh;
  public readonly basketAndTray: BasketAndTray;
  public readonly hands: HandsController;
  public readonly juice: JuiceEffects;

  private readonly container: HTMLElement;
  private readonly composer: EffectComposer | null = null;
  private readonly fxaaPass: ShaderPass | null = null;
  private readonly glassMat: THREE.MeshPhysicalMaterial;
  private readonly glassMesh: THREE.Mesh;
  private readonly envTex: THREE.Texture;
  private readonly studioCockpitGroup = new THREE.Group();
  private neonDeskLightLeft: THREE.PointLight | null = null;
  private neonDeskLightRight: THREE.PointLight | null = null;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly resizeObserver: ResizeObserver | null = null;
  private readonly isWeChatMiniGame: boolean;
  private readonly onPostRender?: (renderer: THREE.WebGLRenderer) => void;

  private cameraMode: CameraMode = 'seated';
  private lobbyMode = false;
  private aspectRatio = 16 / 9;
  private viewportW = 1600;
  private viewportH = 900;
  private readonly isMobileDevice: boolean;
  private currentCamPos = SEATED_CAM_POS.clone();
  private currentCamTarget = SEATED_CAM_TARGET.clone();
  private dramaticZoom = 0;
  private dramaticTargetOffset = new THREE.Vector3();

  // Key 3D hull points of the V3 tall slim upright cabinet (40x56cm + 18.2cm upright tower + plunger + payout dish)
  private readonly machineHullBoardPoints: THREE.Vector3[] = [
    new THREE.Vector3(-23.0, 34.2, 25.2),
    new THREE.Vector3(23.0, 34.2, 25.2),
    new THREE.Vector3(-23.0, 28.5, 6.2),
    new THREE.Vector3(23.0, 28.5, 6.2),
    new THREE.Vector3(-23.0, -36.8, 4.2),
    new THREE.Vector3(23.0, -36.8, 4.2),
    new THREE.Vector3(-22.5, -36.8, -7.2),
    new THREE.Vector3(22.5, -36.8, -7.2),
    new THREE.Vector3(21.2, -44.2, 1.5),
    new THREE.Vector3(-9.4, -44.2, 1.2),
    new THREE.Vector3(9.4, -44.2, 1.2),
    new THREE.Vector3(-19.5, -46.8, 2.8),
    new THREE.Vector3(20.5, -46.8, 2.5),
  ];
  private readonly tmpHullWorld = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpDesiredPos = new THREE.Vector3();
  private readonly tmpDesiredTarget = new THREE.Vector3();
  private readonly tmpDelta = new THREE.Vector3();

  constructor(
    container: HTMLElement,
    layout: BoardLayout,
    assets: LoadedPachinkoAssets,
    options?: SceneManagerOptions,
  ) {
    this.container = container;
    this.isWeChatMiniGame = Boolean(options?.isWeChatMiniGame);
    this.lobbyMode = this.isWeChatMiniGame;
    this.onPostRender = options?.onPostRender;
    this.isMobileDevice =
      this.isWeChatMiniGame ||
      (typeof window !== 'undefined' &&
        (window.matchMedia?.('(pointer: coarse)').matches ||
          Math.min(window.innerWidth, window.innerHeight) <= 768)) ||
      false;
    if (!this.isWeChatMiniGame) {
      RectAreaLightUniformsLib.init();
    }

    const initW = container.clientWidth || window.innerWidth;
    const initH = Math.max(1, container.clientHeight || window.innerHeight);
    this.viewportW = initW;
    this.viewportH = initH;
    this.aspectRatio = initW / initH;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.renderer =
      options?.renderer ??
      new THREE.WebGLRenderer({
        canvas: options?.canvas,
        antialias: true,
        powerPreference: 'high-performance',
      });
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(initW, initH, !this.isWeChatMiniGame);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.isWeChatMiniGame ? 1.18 : 0.94;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if (!options?.canvas && !options?.renderer && typeof container.appendChild === 'function') {
      container.appendChild(this.renderer.domElement);
    }

    const maxAnisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x090807);
    this.scene.fog = new THREE.FogExp2(0x090807, 0.002);

    this.envTex = createIndustrialStudioEnvironment(this.renderer);
    this.scene.environment = this.envTex;

    // near=8.0 (camera is always >=25 units away) boosts mobile depth-buffer precision by 8x and kills Z-fighting!
    this.camera = new THREE.PerspectiveCamera(27.5, initW / initH, 8.0, 400);
    this.camera.position.copy(this.currentCamPos);
    this.camera.lookAt(this.currentCamTarget);

    this.buildStudioStageAndLights();

    this.playfield = new PlayfieldMesh(layout, assets, maxAnisotropy);
    this.basketAndTray = new BasketAndTray(layout, assets);
    this.hands = new HandsController(layout, assets);
    if (this.lobbyMode) {
      this.hands.group.visible = false;
    }
    this.juice = new JuiceEffects();

    this.machineGroup.add(this.playfield.group);
    this.machineGroup.add(this.basketAndTray.apronGroup);
    this.machineGroup.add(this.hands.group);
    this.machineGroup.add(this.juice.group);

    // Sloped crystal anti-glare acrylic hood following the V3 56cm tall side cheeks cleanly
    const boardW = layout.rightOuterWallX - layout.leftWallX + 0.4;
    const glassSlopeLen = Math.hypot(layout.topApexY - layout.bottomY + 0.6, 2.4);
    const glassSlopeAngle = Math.atan2(2.4, layout.topApexY - layout.bottomY + 0.6);
    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.035,
      roughness: 0.03,
      metalness: 0.0,
      reflectivity: 0.85,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 0.55,
      depthWrite: false,
    });
    this.glassMesh = new THREE.Mesh(new THREE.PlaneGeometry(boardW, glassSlopeLen), this.glassMat);
    this.glassMesh.position.set(0, 0.2, 4.35);
    this.glassMesh.rotation.x = glassSlopeAngle;
    if (this.isWeChatMiniGame) {
      // Skip transparent physical glass overdraw on mobile for higher FPS & zero side-wall seam artifacts
      this.glassMesh.visible = false;
    }
    this.machineGroup.add(this.glassMesh);

    this.setTiltDeg(MACHINE_CONFIG.defaultTiltDeg);
    this.scene.add(this.machineGroup);

    const maxSamples = this.renderer.capabilities.maxSamples || 4;
    if (this.isWeChatMiniGame) {
      // Lightweight mobile anti-aliasing pipeline (NO heavy 12-pass Bloom!):
      // UnsignedByteType 4x MSAA RenderTarget + OutputPass + single-pass FXAA eliminates all jagged edges
      // on Android WeChat (which often ignores antialias:true on the primary canvas) at full 60 FPS!
      const mobileTarget = new THREE.WebGLRenderTarget(initW * dpr, initH * dpr, {
        type: THREE.UnsignedByteType,
        samples: Math.min(4, maxSamples),
      });
      this.composer = new EffectComposer(this.renderer, mobileTarget);
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(initW, initH);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new OutputPass());

      this.fxaaPass = new ShaderPass(FXAAShader);
      this.fxaaPass.uniforms.resolution.value.set(1 / Math.max(1, initW * dpr), 1 / Math.max(1, initH * dpr));
      this.composer.addPass(this.fxaaPass);
    } else {
      // Desktop / Web keeps full HDR Bloom + MSAA + FXAA EffectComposer pipeline.
      const msaaTarget = new THREE.WebGLRenderTarget(initW * dpr, initH * dpr, {
        type: THREE.HalfFloatType,
        samples: Math.min(4, maxSamples),
      });
      this.composer = new EffectComposer(this.renderer, msaaTarget);
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(initW, initH);
      this.composer.addPass(new RenderPass(this.scene, this.camera));

      const bloomPass = new UnrealBloomPass(new THREE.Vector2(initW, initH), 0.19, 0.32, 1.85);
      this.composer.addPass(bloomPass);
      this.composer.addPass(new OutputPass());

      this.fxaaPass = new ShaderPass(FXAAShader);
      this.fxaaPass.uniforms.resolution.value.set(1 / Math.max(1, initW * dpr), 1 / Math.max(1, initH * dpr));
      this.composer.addPass(this.fxaaPass);
    }

    this.updateCameraForAspect(initW, initH);

    if (!this.isWeChatMiniGame && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(container);
    }
  }

  private buildStudioStageAndLights(): void {
    // Rich satin dark architectural tabletop that catches soft neon & keylight reflections
    const deskMat = new THREE.MeshPhysicalMaterial({
      color: 0x110f0d,
      roughness: 0.42,
      metalness: 0.14,
      clearcoat: 0.45,
      clearcoatRoughness: 0.26,
      envMapIntensity: 0.22,
    });
    const desk = new THREE.Mesh(new THREE.PlaneGeometry(300, 280), deskMat);
    desk.rotation.x = -Math.PI / 2;
    desk.position.set(0, -13.5, 8);
    desk.receiveShadow = true;
    this.scene.add(desk);

    // Desktop Option B — Industrial Studio Cockpit Environment (skipped on WeChat portrait for max mobile FPS!)
    if (!this.isWeChatMiniGame) {
      this.buildDesktopCockpitProps();
      this.scene.add(this.studioCockpitGroup);
    }

    const ambient = new THREE.HemisphereLight(
      0xfff3e0,
      this.isWeChatMiniGame ? 0x2c241d : 0x120e0b,
      this.isWeChatMiniGame ? 1.05 : 0.28,
    );
    this.scene.add(ambient);

    const keySpot = new THREE.SpotLight(
      0xffe9c8,
      this.isWeChatMiniGame ? 3.1 : 2.25,
      240,
      Math.PI * 0.38,
      0.85,
      0,
    );
    keySpot.position.set(28, 56, 46);
    keySpot.target.position.set(-2, -1.0, 2);
    keySpot.castShadow = true;
    const shadowRes = this.isWeChatMiniGame ? 1024 : this.isMobileDevice ? 2048 : 4096;
    keySpot.shadow.mapSize.set(shadowRes, shadowRes);
    keySpot.shadow.camera.near = 18;
    keySpot.shadow.camera.far = 175;
    keySpot.shadow.bias = -0.0012;
    keySpot.shadow.normalBias = 0.22;
    keySpot.shadow.radius = 2.0;
    this.scene.add(keySpot);
    this.scene.add(keySpot.target);

    if (this.isWeChatMiniGame) {
      // Fast, bright mobile-native directional fill (zero RectAreaLight LTC overhead, matches desktop brightness on Android/iOS!)
      const mobileFrontFill = new THREE.DirectionalLight(0xffeed6, 1.25);
      mobileFrontFill.position.set(0, 42, 48);
      this.scene.add(mobileFrontFill);
    } else {
      const canopyAreaLight = new THREE.RectAreaLight(0xffd89c, 1.15, 30, 4.0);
      canopyAreaLight.position.set(0, 14.5, -24.5);
      canopyAreaLight.lookAt(0, -1.0, 4.0);
      this.scene.add(canopyAreaLight);

      const consoleSoftbox = new THREE.RectAreaLight(0xffe3bd, 1.42, 46, 7.2);
      consoleSoftbox.position.set(0, 26.0, 42.0);
      consoleSoftbox.lookAt(0, -4.5, 34.0);
      this.scene.add(consoleSoftbox);
    }

    // Focused warm fills for both the left stock basket AND the protruding lower payout basin
    const hopperFill = new THREE.PointLight(0xffcc66, 15, 30, 1.6);
    hopperFill.position.set(-14.8, 5.2, 34.5);
    this.scene.add(hopperFill);

    const payoutTrayFill = new THREE.PointLight(0xffe6b8, 12, 28, 1.5);
    payoutTrayFill.position.set(0.0, 2.2, 42.5);
    this.scene.add(payoutTrayFill);

    const rimLight = new THREE.DirectionalLight(0xe4eeff, this.isWeChatMiniGame ? 0.65 : 0.38);
    rimLight.position.set(-38, 36, -24);
    this.scene.add(rimLight);

    // Dynamic neon floor-bounce lights (desktop studio desk only; skipped on WeChat mobile to save 2 PointLights per pixel!)
    if (!this.isWeChatMiniGame) {
      this.neonDeskLightLeft = new THREE.PointLight(0x22d3ee, 18, 68, 1.6);
      this.neonDeskLightLeft.position.set(-32, -4.5, 14);
      this.scene.add(this.neonDeskLightLeft);

      this.neonDeskLightRight = new THREE.PointLight(0xff3b9a, 18, 68, 1.6);
      this.neonDeskLightRight.position.set(32, -4.5, 14);
      this.scene.add(this.neonDeskLightRight);
    }
  }

  /**
   * Desktop Option B tactile studio desk props (shown cleanly on widescreen desktop; hidden on portrait phones):
   * - Matte charcoal architectural desk pad with subtle edge glow
   * - Left transparent amber acrylic spare steel-ball caddy brimming with chrome balls
   * - Right minimalist brushed-aluminum coin/token dish
   * - Atmospheric dark rear studio wall with subtle cyan & magenta vertical light strips
   */
  private buildDesktopCockpitProps(): void {
    const deskY = -13.5;

    // 1. Matte dark walnut/slate studio desk mat
    const matPad = new THREE.MeshStandardMaterial({
      color: 0x171412,
      roughness: 0.62,
      metalness: 0.05,
      envMapIntensity: 0.16,
    });
    const deskPad = new THREE.Mesh(new THREE.BoxGeometry(132, 0.4, 96), matPad);
    deskPad.position.set(0, deskY + 0.2, 6);
    deskPad.receiveShadow = true;
    this.studioCockpitGroup.add(deskPad);

    // Subtle desk front edge neon accents flanking the machine
    const cyanBarMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, toneMapped: false });
    const pinkBarMat = new THREE.MeshBasicMaterial({ color: 0xf43f8e, toneMapped: false });
    const leftEdgeBar = new THREE.Mesh(new THREE.BoxGeometry(34, 0.18, 0.22), cyanBarMat);
    leftEdgeBar.position.set(-45, deskY + 0.44, 53.7);
    this.studioCockpitGroup.add(leftEdgeBar);
    const rightEdgeBar = new THREE.Mesh(new THREE.BoxGeometry(34, 0.18, 0.22), pinkBarMat);
    rightEdgeBar.position.set(45, deskY + 0.44, 53.7);
    this.studioCockpitGroup.add(rightEdgeBar);

    // 2. Left Tactile Amber Acrylic Spare Steel-Ball Caddy (real instanced chrome balls!)
    const caddyX = -35.5;
    const caddyZ = 22.0;
    const obsMat = new THREE.MeshStandardMaterial({ color: 0x111216, roughness: 0.35, metalness: 0.4 });
    const amberGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0xf6b922,
      roughness: 0.1,
      metalness: 0.0,
      clearcoat: 0.9,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });

    const caddyBase = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.7, 13.8), obsMat);
    caddyBase.position.set(caddyX, deskY + 0.75, caddyZ);
    caddyBase.receiveShadow = true;
    caddyBase.castShadow = true;
    this.studioCockpitGroup.add(caddyBase);

    const wallDefs: Array<[number, number, number, number, number]> = [
      [12.4, 5.4, 0.3, 0, 6.8],
      [12.4, 5.4, 0.3, 0, -6.8],
      [0.3, 5.4, 13.8, -6.1, 0],
      [0.3, 5.4, 13.8, 6.1, 0],
    ];
    for (const [w, h, d, ox, oz] of wallDefs) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), amberGlassMat);
      wall.position.set(caddyX + ox, deskY + 3.4, caddyZ + oz);
      this.studioCockpitGroup.add(wall);
    }

    const spareBallGeo = new THREE.SphereGeometry(0.84, 18, 14);
    const spareBallMat = new THREE.MeshPhysicalMaterial({
      color: 0xf4f7fb,
      metalness: 1.0,
      roughness: 0.05,
      clearcoat: 0.4,
      envMapIntensity: 2.1,
    });
    const ballPts: THREE.Vector3[] = [];
    for (let lyr = 0; lyr < 2; lyr++) {
      for (let r = 0; r < 6; r++) {
        for (let c = 0; c < 5; c++) {
          ballPts.push(
            new THREE.Vector3(
              caddyX - 3.7 + c * 1.85 + (lyr ? 0.35 : 0),
              deskY + 1.92 + lyr * 1.48,
              caddyZ - 4.7 + r * 1.88 + (lyr ? 0.3 : 0),
            ),
          );
        }
      }
    }
    const spareInst = new THREE.InstancedMesh(spareBallGeo, spareBallMat, ballPts.length);
    spareInst.castShadow = true;
    const mat4 = new THREE.Matrix4();
    ballPts.forEach((p, i) => {
      mat4.makeTranslation(p.x, p.y, p.z);
      spareInst.setMatrixAt(i, mat4);
    });
    spareInst.instanceMatrix.needsUpdate = true;
    this.studioCockpitGroup.add(spareInst);

    const caddyPool = new THREE.PointLight(0xffcf70, 14, 34, 1.5);
    caddyPool.position.set(caddyX, deskY + 14, caddyZ + 4);
    this.studioCockpitGroup.add(caddyPool);

    // 3. Right Minimalist Brushed-Aluminum Coaster Dish
    const dishX = 35.5;
    const dishZ = 24.5;
    const alumMat = new THREE.MeshStandardMaterial({
      color: 0xc2c7d0,
      metalness: 0.88,
      roughness: 0.24,
      envMapIntensity: 1.5,
    });
    const dishBase = new THREE.Mesh(new THREE.CylinderGeometry(5.4, 5.8, 0.8, 40), obsMat);
    dishBase.position.set(dishX, deskY + 0.8, dishZ);
    dishBase.castShadow = true;
    dishBase.receiveShadow = true;
    this.studioCockpitGroup.add(dishBase);

    const dishRim = new THREE.Mesh(new THREE.TorusGeometry(5.45, 0.32, 14, 48), alumMat);
    dishRim.rotation.x = Math.PI / 2;
    dishRim.position.set(dishX, deskY + 1.25, dishZ);
    this.studioCockpitGroup.add(dishRim);

    // 4 gleaming chrome steel balls resting naturally inside the right brushed-aluminum studio dish
    const dishBallOffsets: Array<[number, number]> = [
      [-1.3, -0.7],
      [0.6, -1.1],
      [-0.2, 0.9],
      [1.7, 0.5],
    ];
    for (const [ox, oz] of dishBallOffsets) {
      const db = new THREE.Mesh(spareBallGeo, spareBallMat);
      db.position.set(dishX + ox, deskY + 1.98, dishZ + oz);
      db.castShadow = true;
      this.studioCockpitGroup.add(db);
    }

    const dishPool = new THREE.PointLight(0xffb5d8, 12, 32, 1.5);
    dishPool.position.set(dishX, deskY + 13, dishZ + 4);
    this.studioCockpitGroup.add(dishPool);

    // 4. Atmospheric Dark Studio Back Wall + Vertical Cyan / Magenta Accent Strips
    const backWallMat = new THREE.MeshStandardMaterial({
      color: 0x0c0a0e,
      roughness: 0.78,
      metalness: 0.05,
    });
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(260, 140), backWallMat);
    backWall.position.set(0, 42, -52);
    this.studioCockpitGroup.add(backWall);

    const wallStripL = new THREE.Mesh(
      new THREE.BoxGeometry(0.65, 108, 0.5),
      new THREE.MeshBasicMaterial({ color: 0x16a8d6, toneMapped: false }),
    );
    wallStripL.position.set(-56, 36, -51.4);
    this.studioCockpitGroup.add(wallStripL);

    const wallStripR = new THREE.Mesh(
      new THREE.BoxGeometry(0.65, 108, 0.5),
      new THREE.MeshBasicMaterial({ color: 0xd62472, toneMapped: false }),
    );
    wallStripR.position.set(56, 36, -51.4);
    this.studioCockpitGroup.add(wallStripR);
  }

  public setNeonDeskGlow(color: THREE.Color, strength: number): void {
    if (!this.neonDeskLightLeft || !this.neonDeskLightRight) return;
    this.neonDeskLightLeft.color.copy(color);
    this.neonDeskLightRight.color.copy(color);
    const inten = Math.max(6, Math.min(34, strength * 14));
    this.neonDeskLightLeft.intensity = inten;
    this.neonDeskLightRight.intensity = inten;
  }

  public setTiltDeg(tiltDeg: number): void {
    const rad = (tiltDeg * Math.PI) / 180;
    this.machineGroup.rotation.x = -(Math.PI / 2 - rad);
    this.machineGroup.position.set(0, 1.8, 0);
    this.machineGroup.updateMatrixWorld(true);
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
  }

  public setGlassOpacity(opacity: number): void {
    this.glassMat.opacity = Math.max(0, Math.min(0.24, opacity));
    this.glassMesh.visible = this.glassMat.opacity > 0.005;
  }

  public setBallMaterial(kind: BallMaterialKind): void {
    this.playfield.setBallMaterial(kind);
    this.basketAndTray.setBallMaterial(kind);
    this.hands.setBallMaterial(kind);
  }

  public setDramaticFocus(active: boolean, boardX: number = 0): void {
    if (active) {
      this.dramaticZoom = 1;
      this.dramaticTargetOffset.set(boardX * 0.2, -1.5, 11.5);
    } else {
      this.dramaticZoom = 0;
    }
  }

  public hitTestInteractive(clientX: number, clientY: number): InteractiveHit | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const targets: THREE.Object3D[] = [
      this.playfield.plungerHitMesh,
      this.basketAndTray.startButtonHitMesh,
      this.basketAndTray.feed5HitMesh,
      this.basketAndTray.feederHitMesh,
      this.basketAndTray.collectPromptSprite,
      this.basketAndTray.payoutTrayHitMesh,
      this.basketAndTray.basketHitMesh,
    ];
    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return null;

    const first = hits[0].object;
    if (first === this.playfield.plungerHitMesh) return { kind: 'plunger' };
    if (first === this.basketAndTray.startButtonHitMesh) return { kind: 'start' };
    if (first === this.basketAndTray.feed5HitMesh) return { kind: 'feed5' };
    if (first === this.basketAndTray.feederHitMesh) return { kind: 'feeder' };
    if (
      first === this.basketAndTray.payoutTrayHitMesh ||
      first === this.basketAndTray.collectPromptSprite
    ) {
      return { kind: 'payoutTray' };
    }
    if (first === this.basketAndTray.basketHitMesh) return { kind: 'basket' };
    return null;
  }

  public setLobbyMode(enabled: boolean): void {
    this.lobbyMode = enabled;
    this.hands.group.visible = !enabled;
  }

  public isLobbyMode(): boolean {
    return this.lobbyMode;
  }

  public applyEquippedSkins(skins: EquippedSkins): void {
    const baseMat: BallMaterialKind = skins.ball === 'ceramic' ? 'ceramic' : 'steel';
    this.setBallMaterial(baseMat);

    // Subtle emissive / tint accents for unlockable skins without altering classic original look
    if (skins.cabinet === 'neon') {
      this.scene.background = new THREE.Color(0x070914);
    } else if (skins.cabinet === 'gold') {
      this.scene.background = new THREE.Color(0x110d06);
    } else {
      this.scene.background = new THREE.Color(0x090807);
    }
  }

  private isPortraitMobileLayout(): boolean {
    return this.viewportW <= 820 || (this.aspectRatio < 1.0 && this.viewportW <= 1024);
  }

  private getPortraitSafeInsetsPx(): { top: number; bottom: number } {
    if (!this.isPortraitMobileLayout()) return { top: 0, bottom: 0 };
    if (this.isWeChatMiniGame) {
      // Shift machine downward to fill the bottom area cleanly while giving top capsule breathing room
      return { top: 120, bottom: 0 };
    }
    // Matches the compact top horizontal toolbar (~46px) & bottom thumb dock (~96px)
    return { top: 52, bottom: 100 };
  }

  /**
   * Computes exact camera pose for desktop 16:9 AND portrait smartphones of any aspect ratio:
   * - Desktop (>= 1.05): keeps the exact full-frame Scheme-D2 low-angle seated perspective untouched.
   * - Portrait / narrow (< 1.05): elevates viewing angle smoothly toward a rich 58° arcade hero view
   *   so the tall playfield unfolds vertically (zero squashed horizontal strip!), then solves exact
   *   3D bounding-hull fit horizontally AND vertically inside the unobstructed middle showcase area
   *   so 100% of the entire cabinet, neon, plunger, payout dish & hands stay completely visible!
   */
  private computeResponsiveCameraPose(outPos: THREE.Vector3, outTarget: THREE.Vector3): void {
    if (this.aspectRatio >= 1.05) {
      outPos.copy(this.cameraMode === 'seated' ? SEATED_CAM_POS : TOPDOWN_CAM_POS);
      outTarget.copy(this.cameraMode === 'seated' ? SEATED_CAM_TARGET : TOPDOWN_CAM_TARGET);
      return;
    }

    this.machineGroup.updateMatrixWorld(true);

    // Smoothly adjust pitch for tall upright V3 cabinet on portrait phones (38° makes the headboard much more upright & direct!)
    const portraitBlend = THREE.MathUtils.clamp((1.05 - this.aspectRatio) / 0.42, 0, 1);
    const elevDeg =
      this.cameraMode === 'seated'
        ? THREE.MathUtils.lerp(30, 38, portraitBlend)
        : THREE.MathUtils.lerp(60, 66, portraitBlend);
    const elevRad = THREE.MathUtils.degToRad(elevDeg);

    // Camera basis vectors looking from (0, sin, cos) toward target
    this.tmpDir.set(0, Math.sin(elevRad), Math.cos(elevRad)).normalize();
    this.tmpRight.set(1, 0, 0);
    this.tmpUp.set(0, Math.cos(elevRad), -Math.sin(elevRad)).normalize();

    const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const halfTanV = Math.tan(vFovRad * 0.5);
    const halfTanH = halfTanV * this.aspectRatio;

    const insets = this.getPortraitSafeInsetsPx();
    const safeH = Math.max(200, this.viewportH - insets.top - insets.bottom);
    const maxNdcX = 0.982;
    const maxNdcY = (safeH / Math.max(1, this.viewportH)) * 0.96;

    // Start at machine visual centroid, then run 3 exact projection-centering passes
    outTarget.set(0, 2.5, 5.5);
    let dist = 140;

    for (let iter = 0; iter < 3; iter++) {
      let reqDist = 65;
      for (const localPt of this.machineHullBoardPoints) {
        this.tmpHullWorld.copy(localPt).applyMatrix4(this.machineGroup.matrixWorld);
        this.tmpDelta.copy(this.tmpHullWorld).sub(outTarget);
        const along = this.tmpDelta.dot(this.tmpDir);
        const u = Math.abs(this.tmpDelta.dot(this.tmpRight));
        const v = Math.abs(this.tmpDelta.dot(this.tmpUp));
        const dH = along + u / Math.max(0.05, halfTanH * maxNdcX);
        const dV = along + v / Math.max(0.05, halfTanV * maxNdcY);
        if (dH > reqDist) reqDist = dH;
        if (dV > reqDist) reqDist = dV;
      }
      dist = reqDist;

      // Measure actual min/max projected vertical NDC and shift target along camUp to dead-center it!
      let minNdcY = Infinity;
      let maxNdcYActual = -Infinity;
      for (const localPt of this.machineHullBoardPoints) {
        this.tmpHullWorld.copy(localPt).applyMatrix4(this.machineGroup.matrixWorld);
        this.tmpDelta.copy(this.tmpHullWorld).sub(outTarget);
        const depth = Math.max(10, dist - this.tmpDelta.dot(this.tmpDir));
        const v = this.tmpDelta.dot(this.tmpUp);
        const ndcY = v / (depth * halfTanV);
        if (ndcY < minNdcY) minNdcY = ndcY;
        if (ndcY > maxNdcYActual) maxNdcYActual = ndcY;
      }
      const centerErrNdc = (minNdcY + maxNdcYActual) * 0.5;
      const worldShift = centerErrNdc * dist * halfTanV;
      outTarget.addScaledVector(this.tmpUp, worldShift);
    }

    outPos.copy(outTarget).addScaledVector(this.tmpDir, dist);
  }

  public renderFrame(dt: number, timeSec: number): void {
    const desiredPos = this.tmpDesiredPos;
    const desiredTarget = this.tmpDesiredTarget;
    if (this.lobbyMode) {
      // Cinematic 3/4 exterior hero showcase angle for the 3D Lobby view
      const swayX = Math.sin(timeSec * 0.42) * 14.0;
      const swayY = Math.cos(timeSec * 0.31) * 3.5;
      desiredPos.set(30.0 + swayX, 56.0 + swayY, 134.0);
      desiredTarget.set(0.0, 2.0, 2.0);
    } else {
      this.computeResponsiveCameraPose(desiredPos, desiredTarget);
    }

    if (this.dramaticZoom > 0 && this.cameraMode === 'seated') {
      const zoomScale = this.aspectRatio < 0.85 ? 0.45 : 1.0;
      desiredPos.z -= 12.0 * zoomScale;
      desiredPos.y -= 5.0 * zoomScale;
      desiredTarget.addScaledVector(this.dramaticTargetOffset, zoomScale);
    }

    const shakeMag = this.juice.shakeIntensity * 0.85;
    const shakeX = shakeMag > 0.002 ? (Math.random() - 0.5) * shakeMag : 0;
    const shakeY = shakeMag > 0.002 ? (Math.random() - 0.5) * shakeMag : 0;
    const lerpAlpha = 1 - Math.exp(-5.8 * dt);
    this.currentCamPos.lerp(desiredPos, lerpAlpha);
    this.currentCamTarget.lerp(desiredTarget, lerpAlpha);

    this.camera.position.set(
      this.currentCamPos.x + shakeX,
      this.currentCamPos.y + shakeY,
      this.currentCamPos.z,
    );
    this.camera.lookAt(this.currentCamTarget);

    this.playfield.cardDispenser.update(dt, timeSec);
    this.basketAndTray.update(dt, timeSec);
    this.juice.update(dt, timeSec);
    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    if (this.onPostRender) {
      const prevAutoClear = this.renderer.autoClear;
      this.renderer.autoClear = false;
      this.onPostRender(this.renderer);
      this.renderer.autoClear = prevAutoClear;
    }
  }

  private updateCameraForAspect(w: number, h: number): void {
    this.viewportW = w;
    this.viewportH = h;
    const aspect = w / Math.max(1, h);
    this.aspectRatio = aspect;

    const isPortrait = aspect < 0.95;
    this.hands.setPortraitMode(isPortrait);
    this.studioCockpitGroup.visible = aspect >= 1.0;

    if (aspect < 0.95) {
      // Portrait phone: crisp 31° architectural lens framing the entire tall upright cabinet edge-to-edge
      this.camera.fov = 31.0;
    } else if (aspect < 16 / 9) {
      const fovBoost = Math.min(6.0, (16 / 9 - aspect) * 7.5);
      this.camera.fov = 32.5 + fovBoost;
    } else {
      this.camera.fov = 32.5;
    }
    this.camera.aspect = aspect;

    // Shift frustum vertically on portrait so the full machine sits dead-center between top toolbar & bottom dock
    const insets = this.getPortraitSafeInsetsPx();
    const yShiftPx = (insets.bottom - insets.top) * 0.5;
    if (Math.abs(yShiftPx) > 0.5) {
      this.camera.setViewOffset(w, h, 0, yShiftPx, w, h);
    } else {
      this.camera.clearViewOffset();
    }
    this.camera.updateProjectionMatrix();

    // Snap camera immediately on first layout / orientation change so portrait boots cleanly centered!
    this.computeResponsiveCameraPose(this.currentCamPos, this.currentCamTarget);
    this.camera.position.copy(this.currentCamPos);
    this.camera.lookAt(this.currentCamTarget);
  }

  private handleResize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);
    if (this.composer) {
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(w, h);
    }
    if (this.fxaaPass) {
      this.fxaaPass.uniforms.resolution.value.set(1 / Math.max(1, w * dpr), 1 / Math.max(1, h * dpr));
    }
    this.updateCameraForAspect(w, h);
  }

  public dispose(): void {
    this.resizeObserver?.disconnect();
    this.envTex.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    if (!this.isWeChatMiniGame && this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
