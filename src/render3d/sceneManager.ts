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
  private readonly isMobileDevice: boolean;
  private currentCamPos = SEATED_CAM_POS.clone();
  private currentCamTarget = SEATED_CAM_TARGET.clone();
  private dramaticZoom = 0;
  private dramaticTargetOffset = new THREE.Vector3();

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

    this.updateCameraForAspect(initW / initH);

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

  /**
   * Computes exact camera pose for desktop 16:9 AND narrow portrait smartphones (e.g. 390×844):
   * Guarantees the full 62cm cabinet width (amber basket -> plunger + wrap neon) never clips horizontally
   * and shifts framing slightly upward on portrait screens to leave clean thumb room for the bottom mobile dock!
   */
  private computeResponsiveCameraPose(outPos: THREE.Vector3, outTarget: THREE.Vector3): void {
    const basePos = this.cameraMode === 'seated' ? SEATED_CAM_POS : TOPDOWN_CAM_POS;
    const baseTarget = this.cameraMode === 'seated' ? SEATED_CAM_TARGET : TOPDOWN_CAM_TARGET;
    outPos.copy(basePos);
    outTarget.copy(baseTarget);

    if (this.aspectRatio < 1.15) {
      // Exact horizontal fit math: required half-width 31.8cm inside frustum at current FOV
      const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
      const halfTanH = Math.tan(vFovRad * 0.5) * this.aspectRatio;
      const requiredDist = 32.2 / Math.max(0.08, halfTanH);

      const offset = basePos.clone().sub(baseTarget);
      const baseDist = offset.length();
      if (requiredDist > baseDist) {
        offset.multiplyScalar(requiredDist / baseDist);
        // On tall portrait phones, slightly elevate angle (+6%) & shift look target slightly downward
        // so the full cabinet sits crisply in the upper-middle 72% above the thumb dock!
        if (this.aspectRatio < 0.78 && this.cameraMode === 'seated') {
          offset.y *= 1.06;
          outTarget.y -= 1.2;
          outTarget.z += 2.2;
        }
        outPos.copy(outTarget).add(offset);
      }
    }
  }

  public renderFrame(dt: number, timeSec: number): void {
    const desiredPos = new THREE.Vector3();
    const desiredTarget = new THREE.Vector3();
    this.computeResponsiveCameraPose(desiredPos, desiredTarget);

    if (this.dramaticZoom > 0 && this.cameraMode === 'seated') {
      desiredPos.z -= 12.0;
      desiredPos.y -= 5.0;
      desiredTarget.add(this.dramaticTargetOffset);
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

  private updateCameraForAspect(aspect: number): void {
    this.aspectRatio = aspect;
    if (aspect < 0.85) {
      // Portrait phone: balanced 34° FOV (zero fisheye distortion) paired with exact distance pullback
      this.camera.fov = 34.0;
    } else if (aspect < 16 / 9) {
      const fovBoost = Math.min(8.5, (16 / 9 - aspect) * 10);
      this.camera.fov = 27.5 + fovBoost;
    } else {
      this.camera.fov = 27.5;
    }
    this.camera.aspect = aspect;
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
    this.updateCameraForAspect(w / h);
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
