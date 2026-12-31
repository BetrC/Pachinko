import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { BoardLayout } from '../config/boardLayout';
import { MACHINE_CONFIG, type BallMaterialKind } from '../config/machineConfig';
import { createIndustrialStudioEnvironment, type LoadedPachinkoAssets } from './assetLoader';
import { BasketAndTray } from './basketAndTray';
import { HandsController } from './handsController';
import { JuiceEffects } from './juiceEffects';
import { PlayfieldMesh } from './playfieldMesh';

export type CameraMode = 'seated' | 'topdown';

export type InteractiveHit =
  | { kind: 'plunger' }
  | { kind: 'feeder' }
  | { kind: 'feed5' }
  | { kind: 'start' }
  | { kind: 'payoutTray' }
  | { kind: 'basket' };

// Scheme-1 full-frame low-angle first-person perspective:
// Elevated slightly (+4.5°) so ALL 11 bottom multiplier channels & rolling balls are 100% unobstructed!
const SEATED_CAM_POS = new THREE.Vector3(0.0, 58.5, 114.5);
const SEATED_CAM_TARGET = new THREE.Vector3(0.0, -0.8, 4.3);

// Higher overhead inspection angle
const TOPDOWN_CAM_POS = new THREE.Vector3(0.0, 100.0, 48.0);
const TOPDOWN_CAM_TARGET = new THREE.Vector3(0.0, -2.0, 5.5);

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
  private readonly composer: EffectComposer;
  private readonly glassMat: THREE.MeshPhysicalMaterial;
  private readonly glassMesh: THREE.Mesh;
  private readonly envTex: THREE.Texture;
  private neonDeskLightLeft!: THREE.PointLight;
  private neonDeskLightRight!: THREE.PointLight;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly resizeObserver: ResizeObserver;

  private cameraMode: CameraMode = 'seated';
  private aspectRatio = 16 / 9;
  private viewportW = 1600;
  private viewportH = 900;
  private readonly isMobileDevice: boolean;
  private currentCamPos = SEATED_CAM_POS.clone();
  private currentCamTarget = SEATED_CAM_TARGET.clone();
  private dramaticZoom = 0;
  private dramaticTargetOffset = new THREE.Vector3();

  // Key 3D hull points of the full cabinet + plunger + protruding payout dish (in board-space)
  private readonly machineHullBoardPoints: THREE.Vector3[] = [
    new THREE.Vector3(-30.6, 33.6, 12.2),
    new THREE.Vector3(30.6, 33.6, 12.2),
    new THREE.Vector3(-30.6, 24.0, 9.8),
    new THREE.Vector3(30.6, 24.0, 9.8),
    new THREE.Vector3(-30.6, -34.2, 5.6),
    new THREE.Vector3(30.6, -34.2, 5.6),
    new THREE.Vector3(-30.0, -34.2, -7.8),
    new THREE.Vector3(30.0, -34.2, -7.8),
    new THREE.Vector3(29.8, -42.5, 1.8),
    new THREE.Vector3(-12.2, -45.2, 1.4),
    new THREE.Vector3(12.2, -45.2, 1.4),
    new THREE.Vector3(-23.0, -47.2, 3.2),
    new THREE.Vector3(23.5, -47.2, 3.0),
  ];
  private readonly tmpHullWorld = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpDelta = new THREE.Vector3();

  constructor(container: HTMLElement, layout: BoardLayout, assets: LoadedPachinkoAssets) {
    this.container = container;
    this.isMobileDevice =
      (typeof window !== 'undefined' &&
        (window.matchMedia?.('(pointer: coarse)').matches ||
          Math.min(window.innerWidth, window.innerHeight) <= 768)) ||
      false;
    RectAreaLightUniformsLib.init();

    const initW = container.clientWidth || window.innerWidth;
    const initH = Math.max(1, container.clientHeight || window.innerHeight);
    this.viewportW = initW;
    this.viewportH = initH;
    this.aspectRatio = initW / initH;
    const dpr = Math.min(window.devicePixelRatio, 2);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(initW, initH);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    const maxAnisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x090807);
    this.scene.fog = new THREE.FogExp2(0x090807, 0.002);

    this.envTex = createIndustrialStudioEnvironment(this.renderer);
    this.scene.environment = this.envTex;

    this.camera = new THREE.PerspectiveCamera(27.5, initW / initH, 1.0, 400);
    this.camera.position.copy(this.currentCamPos);
    this.camera.lookAt(this.currentCamTarget);

    this.buildStudioStageAndLights();

    this.playfield = new PlayfieldMesh(layout, assets, maxAnisotropy);
    this.basketAndTray = new BasketAndTray(layout, assets);
    this.hands = new HandsController(layout, assets);
    this.juice = new JuiceEffects();

    this.machineGroup.add(this.playfield.group);
    this.machineGroup.add(this.basketAndTray.apronGroup);
    this.machineGroup.add(this.hands.group);
    this.machineGroup.add(this.juice.group);

    // Sloped crystal anti-glare acrylic hood following the CNC white side cheeks cleanly
    const boardW = layout.rightOuterWallX - layout.leftWallX + 0.4;
    const glassSlopeLen = Math.hypot(layout.topApexY - layout.bottomY + 0.6, 7.0);
    const glassSlopeAngle = Math.atan2(7.0, layout.topApexY - layout.bottomY + 0.6);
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
    this.glassMesh.position.set(0, 0.2, 6.65);
    this.glassMesh.rotation.x = glassSlopeAngle;
    this.machineGroup.add(this.glassMesh);

    this.setTiltDeg(MACHINE_CONFIG.defaultTiltDeg);
    this.scene.add(this.machineGroup);

    const msaaTarget = new THREE.WebGLRenderTarget(initW * dpr, initH * dpr, {
      type: THREE.HalfFloatType,
      samples: this.isMobileDevice ? 2 : 4,
    });
    this.composer = new EffectComposer(this.renderer, msaaTarget);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(initW, initH);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    const bloomPass = new UnrealBloomPass(new THREE.Vector2(initW, initH), 0.28, 0.38, 1.55);
    this.composer.addPass(bloomPass);
    this.composer.addPass(new OutputPass());

    this.updateCameraForAspect(initW, initH);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
  }

  private buildStudioStageAndLights(): void {
    const deskMat = new THREE.MeshStandardMaterial({
      color: 0x0a0908,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.06,
    });
    const desk = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), deskMat);
    desk.rotation.x = -Math.PI / 2;
    desk.position.set(0, -13.5, 8);
    desk.receiveShadow = true;
    this.scene.add(desk);

    const ambient = new THREE.HemisphereLight(0xffe9cc, 0x100c09, 0.26);
    this.scene.add(ambient);

    const keySpot = new THREE.SpotLight(0xffe6c2, 2.85, 230, Math.PI * 0.28, 0.62, 0);
    keySpot.position.set(28, 48, 40);
    keySpot.target.position.set(-2, -2.5, 2);
    keySpot.castShadow = true;
    const shadowRes = this.isMobileDevice ? 2048 : 4096;
    keySpot.shadow.mapSize.set(shadowRes, shadowRes);
    keySpot.shadow.camera.near = 18;
    keySpot.shadow.camera.far = 165;
    keySpot.shadow.bias = -0.00018;
    keySpot.shadow.normalBias = 0.04;
    keySpot.shadow.radius = 2.0;
    this.scene.add(keySpot);
    this.scene.add(keySpot.target);

    const canopyAreaLight = new THREE.RectAreaLight(0xffd89c, 1.75, 32, 4.0);
    canopyAreaLight.position.set(0, 10.6, -19.5);
    canopyAreaLight.lookAt(0, -2.0, 4.0);
    this.scene.add(canopyAreaLight);

    const consoleSoftbox = new THREE.RectAreaLight(0xffe3bd, 1.38, 52, 7.2);
    consoleSoftbox.position.set(0, 26.0, 36.0);
    consoleSoftbox.lookAt(0, -4.5, 28.0);
    this.scene.add(consoleSoftbox);

    // Focused warm fills for both the left stock basket AND the protruding lower payout basin
    const hopperFill = new THREE.PointLight(0xffcc66, 15, 30, 1.6);
    hopperFill.position.set(-18.4, 6.2, 29.0);
    this.scene.add(hopperFill);

    const payoutTrayFill = new THREE.PointLight(0xffe6b8, 12, 28, 1.5);
    payoutTrayFill.position.set(0.8, 3.0, 36.8);
    this.scene.add(payoutTrayFill);

    const rimLight = new THREE.DirectionalLight(0xdce6f5, 0.36);
    rimLight.position.set(-38, 36, -24);
    this.scene.add(rimLight);

    // Subtle dynamic neon floor-bounce lights flanking the cabinet on the dark studio desk!
    this.neonDeskLightLeft = new THREE.PointLight(0xff923b, 14, 58, 1.7);
    this.neonDeskLightLeft.position.set(-34, -4.5, 14);
    this.scene.add(this.neonDeskLightLeft);

    this.neonDeskLightRight = new THREE.PointLight(0x52c8ff, 14, 58, 1.7);
    this.neonDeskLightRight.position.set(34, -4.5, 14);
    this.scene.add(this.neonDeskLightRight);
  }

  public setNeonDeskGlow(color: THREE.Color, strength: number): void {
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
    if (first === this.basketAndTray.payoutTrayHitMesh) return { kind: 'payoutTray' };
    if (first === this.basketAndTray.basketHitMesh) return { kind: 'basket' };
    return null;
  }

  private isPortraitMobileLayout(): boolean {
    return this.viewportW <= 820 || (this.aspectRatio < 1.0 && this.viewportW <= 1024);
  }

  private getPortraitSafeInsetsPx(): { top: number; bottom: number } {
    if (!this.isPortraitMobileLayout()) return { top: 0, bottom: 0 };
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

    // Smoothly elevate pitch as viewport narrows into portrait so the tall machine fills the screen
    // while keeping the 26°-tilted headboard LED large, crisp & dramatic!
    const portraitBlend = THREE.MathUtils.clamp((1.05 - this.aspectRatio) / 0.42, 0, 1);
    const elevDeg =
      this.cameraMode === 'seated'
        ? THREE.MathUtils.lerp(30, 54, portraitBlend)
        : THREE.MathUtils.lerp(64, 76, portraitBlend);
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
    const desiredPos = new THREE.Vector3();
    const desiredTarget = new THREE.Vector3();
    this.computeResponsiveCameraPose(desiredPos, desiredTarget);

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

    this.basketAndTray.update(dt, timeSec);
    this.juice.update(dt, timeSec);
    this.composer.render();
  }

  private updateCameraForAspect(w: number, h: number): void {
    this.viewportW = w;
    this.viewportH = h;
    const aspect = w / Math.max(1, h);
    this.aspectRatio = aspect;

    const isPortrait = aspect < 0.92;
    this.hands.setPortraitMode(isPortrait);

    if (aspect < 0.92) {
      // Portrait phone: architectural 30° lens avoids wide-angle distortion so headboard & console both read large
      this.camera.fov = 30.0;
    } else if (aspect < 16 / 9) {
      const fovBoost = Math.min(8.5, (16 / 9 - aspect) * 10);
      this.camera.fov = 27.5 + fovBoost;
    } else {
      this.camera.fov = 27.5;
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
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.updateCameraForAspect(w, h);
  }

  public dispose(): void {
    this.resizeObserver.disconnect();
    this.envTex.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
