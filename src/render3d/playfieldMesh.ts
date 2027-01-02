import * as THREE from 'three';
import type { BoardLayout } from '../config/boardLayout';
import { MACHINE_CONFIG, type BallMaterialKind } from '../config/machineConfig';
import type { LaneLightState, LaneTier, RoundPhase } from '../core/types';

export interface PerimeterNeonState {
  phase: RoundPhase;
  ladderLevel: number;
  stagedBetBalls: number;
  inFunnelBalls: number;
  pullRatio: number;
  isPulling: boolean;
  isPayoutActive: boolean;
  payoutTier: LaneTier;
  combo: number;
  slowMoActive: boolean;
  hasUncollectedRewards: boolean;
}
import type { LiveBallState } from '../physics/world';
import type { LoadedPachinkoAssets } from './assetLoader';
import { createPlayfieldCompositeTexture } from './boardArtTexture';
import { CardDispenser3D } from './cardDispenser';
import { HeadboardDisplay, type HeadboardDisplayData } from './headboardDisplay';
import {
  createBrushedMetalMap,
  createMattePowderCoatMap,
  createSoftShadowDiscTexture,
} from './surfaceTextures';

interface SlotVisual {
  topLedMat: THREE.MeshStandardMaterial;
  glowWashMat: THREE.MeshBasicMaterial;
  numMesh: THREE.Mesh;
  numCanvas: HTMLCanvasElement;
  numTex: THREE.CanvasTexture;
  lastText: string;
  lastTier: LaneTier;
}

interface BallRenderEntry {
  mesh: THREE.Mesh;
  shadowMesh: THREE.Mesh;
  quat: THREE.Quaternion;
  prevX: number;
  prevY: number;
}

const TEMP_AXIS = new THREE.Vector3();
const TEMP_DELTA_Q = new THREE.Quaternion();
const TEMP_COLOR = new THREE.Color();
const TEMP_MAT4 = new THREE.Matrix4();
const TEMP_POS = new THREE.Vector3();
const TEMP_SCALE = new THREE.Vector3(1, 1, 1);
const IDENTITY_Q = new THREE.Quaternion();

/**
 * Photorealistic Scheme-D2 Playfield Renderer:
 * - Brushed metallic anodized surfaces + powder-coat micro-grain
 * - Soft radial contact shadows under EVERY pin and EVERY rolling steel ball (Octane grounding!)
 * - Authentic D2 satin brushed-silver bottom channels with recessed top frosted LED bars + crisp dark numerals
 * - Diegetic 3-module amber dot-matrix top LED headboard
 * - Knurled chrome & exposed coil spring plunger
 */
export class PlayfieldMesh {
  public readonly group = new THREE.Group();
  public readonly plungerHitMesh: THREE.Mesh;
  public readonly cardDispenser: CardDispenser3D;
  public readonly headboard: HeadboardDisplay;

  private readonly layout: BoardLayout;
  private readonly pinHeadMesh: THREE.InstancedMesh;
  private readonly pinFlashIntensity: Float32Array;
  private readonly slots: SlotVisual[] = [];
  private readonly sideLedMats: THREE.MeshStandardMaterial[] = [];
  private readonly neonLeftSegs: Array<THREE.MeshStandardMaterial | null> = [null, null, null, null, null, null];
  private readonly neonRightSegs: Array<THREE.MeshStandardMaterial | null> = [null, null, null, null, null, null];
  private readonly neonFrontMats: THREE.MeshStandardMaterial[] = [];
  private neonTopCrownMat: THREE.MeshStandardMaterial | null = null;
  private neonTrayGlowMat: THREE.MeshStandardMaterial | null = null;
  private neonFeedWave = -1;
  private readonly neonDominantColor = new THREE.Color(0xff9f43);
  private payoutSpoutLedMat: THREE.MeshStandardMaterial | null = null;
  private feederLedMat: THREE.MeshStandardMaterial | null = null;

  private readonly steelMat: THREE.MeshPhysicalMaterial;
  private readonly ceramicMat: THREE.MeshPhysicalMaterial;
  private readonly ballGeo: THREE.SphereGeometry;
  private readonly ballShadowGeo: THREE.PlaneGeometry;
  private readonly ballShadowMat: THREE.MeshBasicMaterial;
  private readonly ballEntries = new Map<number, BallRenderEntry>();
  private currentMaterial: BallMaterialKind = 'steel';

  private readonly plungerRodAnchor = new THREE.Group();
  private readonly plungerSpringAnchor = new THREE.Group();
  private readonly plungerBaseY: number;
  private currentPullRatio = 0;

  constructor(layout: BoardLayout, assets: LoadedPachinkoAssets, maxAnisotropy: number) {
    this.layout = layout;
    this.plungerBaseY = layout.plungerRestY;

    const shadowTex = createSoftShadowDiscTexture();
    this.ballShadowGeo = new THREE.PlaneGeometry(MACHINE_CONFIG.ballRadius * 3.0, MACHINE_CONFIG.ballRadius * 3.0);
    this.ballShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });

    this.ballGeo = new THREE.SphereGeometry(MACHINE_CONFIG.ballRadius, 36, 28);
    this.steelMat = new THREE.MeshPhysicalMaterial({
      color: 0xe6edf7,
      metalness: 0.68,
      roughness: 0.16,
      clearcoat: 0.45,
      clearcoatRoughness: 0.12,
      envMapIntensity: 1.5,
    });
    this.ceramicMat = new THREE.MeshPhysicalMaterial({
      color: 0xfffcf6,
      metalness: 0.02,
      roughness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.05,
    });

    this.mountBlenderCabinetAndArt(assets, maxAnisotropy);

    const boardW = layout.rightOuterWallX - layout.leftWallX;
    this.headboard = new HeadboardDisplay(boardW, layout.topApexY, maxAnisotropy);
    this.group.add(this.headboard.mesh);

    this.cardDispenser = new CardDispenser3D(layout.topApexY);
    this.group.add(this.cardDispenser.group);

    this.pinFlashIntensity = new Float32Array(layout.pins.length);
    this.pinHeadMesh = this.buildInstancedBlenderPins(assets, shadowTex);
    this.buildSatinSilverSlotLights();
    this.plungerHitMesh = this.mountBlenderPlunger(assets);
  }

  private mountBlenderCabinetAndArt(assets: LoadedPachinkoAssets, maxAnisotropy: number): void {
    const brushedMap = createBrushedMetalMap();
    const powderMap = createMattePowderCoatMap();
    assets.cabinetAo.anisotropy = maxAnisotropy;

    const cabinetRoot = assets.cabinet.scene.clone(true);
    cabinetRoot.rotation.x = Math.PI / 2;

    // Physically elongate the lower front control deck downward from its own top edge (minZ in glTF space)
    // by +24% (~1.8cm) without shifting its top edge or overlapping the lower payout tray!
    const deckStretchNames = new Set([
      'FrontConsoleMainDeck',
      'FrontConsoleUnderSlab',
      'FrontConsoleLeftBlock',
      'FeederModulePlate',
    ]);
    const lowerShiftNames = new Set([
      'PayoutTrayDish',
      'PayoutTrayDish_InnerPad',
      'LowerSpoutFrame',
      'LowerSpoutMouth',
      'PayoutSpoutLED',
      'NeonTrayGlow',
      'NeonFrontLeft',
      'NeonFrontRight',
    ]);
    cabinetRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh && deckStretchNames.has(obj.name)) {
        obj.geometry = obj.geometry.clone();
        obj.geometry.computeBoundingBox();
        const bb = obj.geometry.boundingBox;
        if (bb) {
          const minZ = bb.min.z;
          obj.geometry.translate(0, 0, -minZ);
          obj.geometry.scale(1, 1, 1.24);
          obj.geometry.translate(0, 0, minZ);
        }
      } else if (lowerShiftNames.has(obj.name)) {
        obj.position.z += 1.85;
      }
    });

    cabinetRoot.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      // Cabinet shell already has baked 2048px Cycles AO (cabinet_ao.png): disabling self-shadow casting
      // eliminates grazing-angle shadow-acne moiré flicker on the inner walls AND speeds up the shadow pass 3x!
      obj.castShadow = false;
      obj.receiveShadow = true;

      if (obj.name === 'InnerBayWallLeft' || obj.name === 'InnerBayWallRight') {
        // Fix exact coplanar Z-fighting: in cabinet.glb both InnerBayWallLeft and SideCheekLeft share x = ±20.0!
        // Offset the inner bay liner 0.08 units inward so it sits cleanly in front of SideCheekLeft/Right.
        obj.position.x += obj.name === 'InnerBayWallLeft' ? 0.08 : -0.08;
      }

      const mat = obj.material as THREE.MeshStandardMaterial;
      if (!mat) return;

      // Bind real Blender Cycles 2048px Raytraced Ambient Occlusion onto every static cabinet mesh with uv1!
      const hasUv1 = Boolean(obj.geometry.attributes.uv1);
      if (
        hasUv1 &&
        obj.name !== 'LEDTubeLeft' &&
        obj.name !== 'LEDTubeRight' &&
        obj.name !== 'CanopyUnderLamp' &&
        !obj.name.startsWith('StatusJewel') &&
        obj.name !== 'PayoutSpoutLED' &&
        obj.name !== 'FeederIntakeLED' &&
        !obj.name.startsWith('Neon') &&
        !obj.name.startsWith('FeederGuide') &&
        !obj.name.startsWith('HopperFrontGlass') &&
        !obj.name.startsWith('HopperLeftGlass') &&
        !obj.name.startsWith('HopperRightGlass')
      ) {
        mat.aoMap = assets.cabinetAo;
        mat.aoMapIntensity = 0.88;
      }

      if (obj.name.startsWith('Neon') && !obj.name.startsWith('NeonChannel')) {
        const cloned = mat.clone();
        cloned.color = new THREE.Color(0xfff4e6);
        cloned.emissive = new THREE.Color(0xff9f43);
        cloned.emissiveIntensity = 1.65;
        cloned.roughness = 0.14;
        cloned.toneMapped = false;
        cloned.polygonOffset = true;
        cloned.polygonOffsetFactor = -2;
        cloned.polygonOffsetUnits = -2;
        obj.material = cloned;
        obj.castShadow = false;
        obj.receiveShadow = false;

        if (obj.name.startsWith('NeonLeft_')) {
          const idx = Number(obj.name.slice('NeonLeft_'.length));
          if (idx >= 0 && idx < 6) this.neonLeftSegs[idx] = cloned;
        } else if (obj.name.startsWith('NeonRight_')) {
          const idx = Number(obj.name.slice('NeonRight_'.length));
          if (idx >= 0 && idx < 6) this.neonRightSegs[idx] = cloned;
        } else if (obj.name === 'NeonTopCrown') {
          this.neonTopCrownMat = cloned;
        } else if (obj.name === 'NeonTrayGlow') {
          this.neonTrayGlowMat = cloned;
        } else if (obj.name === 'NeonFrontLeft' || obj.name === 'NeonFrontRight') {
          this.neonFrontMats.push(cloned);
        }
      } else if (obj.name === 'LEDTubeLeft' || obj.name === 'LEDTubeRight') {
        const cloned = mat.clone();
        cloned.emissive = new THREE.Color(0xffe6ba);
        cloned.emissiveIntensity = 1.45;
        cloned.toneMapped = false;
        obj.material = cloned;
        obj.castShadow = false;
        obj.receiveShadow = false;
        // Sit cleanly in front of InnerBayWallLeft/Right (which is offset ±0.08 from SideCheekLeft/Right)
        obj.position.x += obj.name === 'LEDTubeLeft' ? 0.14 : -0.14;
        this.sideLedMats.push(cloned);
      } else if (obj.name === 'PayoutSpoutLED') {
        const cloned = mat.clone();
        cloned.emissive = new THREE.Color(0xffb703);
        cloned.emissiveIntensity = 0.35;
        cloned.toneMapped = false;
        obj.material = cloned;
        this.payoutSpoutLedMat = cloned;
      } else if (obj.name === 'FeederIntakeLED') {
        const cloned = mat.clone();
        cloned.emissive = new THREE.Color(0xffb703);
        cloned.emissiveIntensity = 0.85;
        cloned.toneMapped = false;
        obj.material = cloned;
        this.feederLedMat = cloned;
      } else if (mat.name === 'ClearAcrylicGuide') {
        mat.transparent = true;
        mat.opacity = 0.28;
        mat.depthWrite = false;
        mat.roughness = 0.06;
        mat.envMapIntensity = 1.6;
      } else if (obj.name === 'CanopyUnderLamp') {
        const cloned = mat.clone();
        cloned.emissive = new THREE.Color(0xfff1d4);
        cloned.emissiveIntensity = 2.1;
        cloned.toneMapped = false;
        obj.material = cloned;
      } else if (mat.name === 'BrushedFeederSlope') {
        // Silky matte bead-blasted aluminum funnel slope — ZERO UV stripe banding!
        mat.bumpMap = powderMap;
        mat.bumpScale = 0.006;
        mat.roughness = 0.34;
        mat.envMapIntensity = 1.05;
        mat.aoMap = null;
      } else if (
        mat.name === 'AnodizedBurntOrange' ||
        mat.name === 'BrushedMachinedAlum' ||
        mat.name === 'SatinSlotAluminum' ||
        mat.name === 'AnodizedObsidianBlack'
      ) {
        mat.bumpMap = brushedMap;
        mat.bumpScale = mat.name === 'AnodizedBurntOrange' ? 0.015 : 0.012;
        mat.roughnessMap = brushedMap;
        mat.envMapIntensity = mat.name === 'AnodizedBurntOrange' ? 1.75 : 1.55;
      } else if (mat.name === 'CNCWarmWhiteAlum' || mat.name === 'InnerBayWarmCream') {
        // Unify InnerBayWarmCream with CNCWarmWhiteAlum so there is zero color-shift seam across the cabinet walls!
        mat.color.setRGB(0.74, 0.71, 0.65);
        mat.metalness = 0.05;
        mat.bumpMap = null;
        mat.roughness = 0.48;
        mat.envMapIntensity = 0.78;
      } else if (mat.name === 'TranslucentYellowHopper') {
        mat.transparent = true;
        mat.opacity = 0.44;
        mat.depthWrite = false;
        mat.roughness = 0.1;
        mat.envMapIntensity = 1.4;
      } else if (mat.metalness > 0.75) {
        mat.envMapIntensity = 2.0;
      }
    });
    this.group.add(cabinetRoot);

    // Rich archival mid-tone playfield print with max anisotropic crispness
    const boardW = this.layout.rightOuterWallX - this.layout.leftWallX;
    const boardH = this.layout.topApexY - this.layout.bottomY;
    const compositeTex = createPlayfieldCompositeTexture(this.layout, assets.playfieldArt);
    compositeTex.anisotropy = maxAnisotropy;

    const boardMat = new THREE.MeshPhysicalMaterial({
      color: 0xc2b8a8,
      map: compositeTex,
      roughness: 0.56,
      metalness: 0.02,
      clearcoat: 0.12,
      clearcoatRoughness: 0.34,
      envMapIntensity: 0.4,
    });
    const boardMesh = new THREE.Mesh(new THREE.PlaneGeometry(boardW, boardH), boardMat);
    boardMesh.receiveShadow = true;
    boardMesh.position.set(0, 0, 0.01);
    this.group.add(boardMesh);
  }

  private buildInstancedBlenderPins(
    assets: LoadedPachinkoAssets,
    shadowTex: THREE.Texture,
  ): THREE.InstancedMesh {
    const count = this.layout.pins.length;

    let shaftMeshSrc: THREE.Mesh | null = null;
    let headMeshSrc: THREE.Mesh | null = null;
    assets.pinUnit.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.name === 'PinShaft') shaftMeshSrc = obj;
        if (obj.name === 'PinHead') headMeshSrc = obj;
      }
    });

    if (!shaftMeshSrc || !headMeshSrc) {
      throw new Error('pin_unit.glb is missing PinShaft or PinHead meshes');
    }

    const shaftGeo = (shaftMeshSrc as THREE.Mesh).geometry.clone().rotateX(Math.PI / 2);
    const headGeo = (headMeshSrc as THREE.Mesh).geometry.clone().rotateX(Math.PI / 2);

    const shaftMat = new THREE.MeshStandardMaterial({
      color: 0xdce2eb,
      metalness: 0.96,
      roughness: 0.14,
      envMapIntensity: 1.95,
    });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.95,
      roughness: 0.07,
      envMapIntensity: 2.1,
    });

    const shaftInst = new THREE.InstancedMesh(shaftGeo, shaftMat, count);
    shaftInst.castShadow = true;
    shaftInst.receiveShadow = true;

    const headInst = new THREE.InstancedMesh(headGeo, headMat, count);
    headInst.castShadow = true;

    // Grounded soft contact shadow disc right at the base of every single pin!
    const pinShadowGeo = new THREE.PlaneGeometry(1.15, 1.15);
    const pinShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const pinShadowInst = new THREE.InstancedMesh(pinShadowGeo, pinShadowMat, count);

    const defaultHeadColor = new THREE.Color(0xf4f7fc);
    const guardHeadColor = new THREE.Color(0xffe094);

    for (let i = 0; i < count; i++) {
      const p = this.layout.pins[i];
      const scaleXY = p.radius / MACHINE_CONFIG.pinRadius;
      TEMP_POS.set(p.x, p.y, 0);
      TEMP_SCALE.set(scaleXY, scaleXY, 1);
      TEMP_MAT4.compose(TEMP_POS, IDENTITY_Q, TEMP_SCALE);
      shaftInst.setMatrixAt(i, TEMP_MAT4);
      headInst.setMatrixAt(i, TEMP_MAT4);
      headInst.setColorAt(i, p.kind === 'guard' ? guardHeadColor : defaultHeadColor);

      TEMP_POS.set(p.x - 0.12, p.y - 0.12, 0.025);
      TEMP_SCALE.set(scaleXY, scaleXY, 1);
      TEMP_MAT4.compose(TEMP_POS, IDENTITY_Q, TEMP_SCALE);
      pinShadowInst.setMatrixAt(i, TEMP_MAT4);
    }

    shaftInst.instanceMatrix.needsUpdate = true;
    headInst.instanceMatrix.needsUpdate = true;
    pinShadowInst.instanceMatrix.needsUpdate = true;
    if (headInst.instanceColor) headInst.instanceColor.needsUpdate = true;

    this.group.add(pinShadowInst);
    this.group.add(shaftInst);
    this.group.add(headInst);
    return headInst;
  }

  /**
   * Exact D2 brushed-silver bottom channels:
   * - Top recessed frosted LED light bar (coral / amber-gold / rainbow)
   * - Subtle colored light wash spilling forward onto the satin silver aluminum floor
   * - Crisp dark-charcoal silkscreened multiplier numeral ("×2", "×3", "×5", "×12")
   */
  private buildSatinSilverSlotLights(): void {
    const washGradTex = this.createSlotGlowWashTexture();

    for (const slot of this.layout.slots) {
      const slotW = slot.xMax - slot.xMin - 0.56;
      const slotH = slot.yTop - slot.yFloor;

      // 1. Frosted recessed top LED light bar right at the slot entrance (100% unobstructed!)
      const topLedMat = new THREE.MeshStandardMaterial({
        color: 0x3a3d45,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0,
        roughness: 0.16,
        metalness: 0.05,
        toneMapped: false,
      });
      const topLedMesh = new THREE.Mesh(new THREE.BoxGeometry(slotW * 0.96, 0.32, 0.22), topLedMat);
      topLedMesh.position.set(slot.xCenter, slot.yTop - 0.28, 0.26);
      this.group.add(topLedMesh);

      // 2. Subtle colored light wash spilling gently onto the silver channel floor
      const glowWashMat = new THREE.MeshBasicMaterial({
        map: washGradTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const glowWash = new THREE.Mesh(new THREE.PlaneGeometry(slotW * 0.96, slotH * 0.36), glowWashMat);
      glowWash.position.set(slot.xCenter, slot.yTop - 2.0, 0.22);
      this.group.add(glowWash);

      // 3. Clean unified horizontal multiplier badge right below the thin LED bar!
      const numCanvas = document.createElement('canvas');
      numCanvas.width = 256;
      numCanvas.height = 160;
      const numTex = new THREE.CanvasTexture(numCanvas);
      numTex.colorSpace = THREE.SRGBColorSpace;
      numTex.anisotropy = 8;

      const numMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(slotW * 1.06, slotW * 0.78),
        new THREE.MeshBasicMaterial({
          map: numTex,
          transparent: true,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      numMesh.position.set(slot.xCenter, slot.yTop - 1.68, 0.28);
      this.group.add(numMesh);

      this.slots.push({
        topLedMat,
        glowWashMat,
        numMesh,
        numCanvas,
        numTex,
        lastText: '',
        lastTier: 'off',
      });
    }
  }

  private createSlotGlowWashTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
    grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.22)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 128);
    return new THREE.CanvasTexture(canvas);
  }

  private mountBlenderPlunger(assets: LoadedPachinkoAssets): THREE.Mesh {
    const x = this.layout.launchLaneCenterX;
    const plungerClone = assets.plunger.scene.clone(true);

    const collarNode = plungerClone.getObjectByName('PlungerCollar');
    const springNode = plungerClone.getObjectByName('PlungerSpring');
    const rodNode = plungerClone.getObjectByName('PlungerRodGroup');

    if (!collarNode || !springNode || !rodNode) {
      throw new Error('plunger.glb is missing PlungerCollar, PlungerSpring, or PlungerRodGroup');
    }

    const tuneShadows = (root: THREE.Object3D) => {
      root.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
          const m = o.material as THREE.MeshStandardMaterial;
          if (m && m.metalness > 0.7) {
            // Soften chrome coils/knob slightly so bottom-right plunger has crisp silver luster without specular aliasing!
            m.metalness = 0.72;
            m.roughness = Math.max(m.roughness || 0.12, 0.22);
            m.envMapIntensity = 1.45;
          }
        }
      });
    };

    const consoleFrontY = this.layout.bottomY - 8.4;

    const collarAnchor = new THREE.Group();
    collarAnchor.position.set(x, consoleFrontY, 0.72);
    const collarRot = new THREE.Group();
    collarRot.rotation.x = Math.PI / 2;
    collarRot.add(collarNode);
    collarAnchor.add(collarRot);
    tuneShadows(collarAnchor);
    this.group.add(collarAnchor);

    this.plungerSpringAnchor.position.set(x, consoleFrontY - 0.4, 0.72);
    const springRot = new THREE.Group();
    springRot.rotation.x = Math.PI / 2;
    springRot.add(springNode);
    this.plungerSpringAnchor.add(springRot);
    tuneShadows(this.plungerSpringAnchor);
    this.group.add(this.plungerSpringAnchor);

    this.plungerRodAnchor.position.set(x, this.plungerBaseY, 0.72);
    const rodRot = new THREE.Group();
    rodRot.rotation.x = Math.PI / 2;
    rodRot.add(rodNode);
    this.plungerRodAnchor.add(rodRot);
    tuneShadows(this.plungerRodAnchor);

    const hitMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(4.4, 4.4, 11.5, 12),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hitMesh.position.set(0, -16.5, 0.5);
    this.plungerRodAnchor.add(hitMesh);

    this.group.add(this.plungerRodAnchor);
    return hitMesh;
  }

  public triggerNeonFeedWave(): void {
    this.neonFeedWave = 0;
  }

  /**
   * Drives all 12 wrap-around perimeter neon light tubes dynamically based on live game state.
   * Returns dominant ambient color & bounce strength for syncing the dark studio floor bounce lights!
   */
  public updatePerimeterNeon(
    state: PerimeterNeonState,
    timeSec: number,
    dt: number,
  ): { color: THREE.Color; intensity: number } {
    if (this.neonFeedWave >= 0) {
      this.neonFeedWave += dt * 2.4;
      if (this.neonFeedWave > 1.35) this.neonFeedWave = -1;
    }

    const ladderHexes = [0xff7b00, 0xff9f1c, 0xff2e63, 0x00a8ff, 0x00f5d4, 0xffd43b];
    const applyMat = (mat: THREE.MeshStandardMaterial | null, color: THREE.Color, intensity: number) => {
      if (!mat) return;
      // Keep deep chromatic saturation under ACESFilmicToneMapping (NEVER mix white!)
      mat.emissive.copy(color);
      mat.color.copy(color).multiplyScalar(0.32);
      mat.emissiveIntensity = Math.min(2.35, intensity);
    };

    const segColor = new THREE.Color();
    let ambientStrength = 1.0;

    const segCount = this.neonLeftSegs.length;

    if (state.isPayoutActive) {
      // Fever Rainbow Waterfall across the entire tall cabinet perimeter (floor -> playfield -> upright tower -> crown!)
      ambientStrength = 2.6;
      const isRainbow = state.payoutTier === 'rainbow' || state.payoutTier === 'gold' || state.combo >= 2;
      for (let i = 0; i < segCount; i++) {
        if (isRainbow) {
          segColor.setHSL((timeSec * 0.95 - i * 0.12 + 1) % 1, 1.0, 0.48);
        } else {
          const strobe = 0.78 + 0.22 * Math.sin(timeSec * 22 + i * 0.95);
          segColor.setHex(0xff9f0a).multiplyScalar(strobe);
        }
        const inten = 1.95 + 0.35 * Math.sin(timeSec * 18 - i * 0.8);
        applyMat(this.neonLeftSegs[i], segColor, inten);
        applyMat(this.neonRightSegs[i], segColor, inten);
      }
      if (isRainbow) {
        this.neonDominantColor.setHSL((timeSec * 0.95) % 1, 1.0, 0.48);
      } else {
        this.neonDominantColor.setHex(0xff9f0a);
      }
      applyMat(this.neonTopCrownMat, this.neonDominantColor, 2.1);
      for (const fm of this.neonFrontMats) applyMat(fm, this.neonDominantColor, 1.95);
      applyMat(this.neonTrayGlowMat, new THREE.Color(0xffb703), 2.15);
    } else if (state.phase === 'BET_SPINNING') {
      // High-energy symmetric chase sweep racing upward all the way up the tall tower
      ambientStrength = 1.85;
      const chasePos = (timeSec * 11.5) % segCount;
      for (let i = 0; i < segCount; i++) {
        const dist = Math.min(Math.abs(i - chasePos), segCount - Math.abs(i - chasePos));
        const boost = Math.max(0, 1 - dist * 0.72);
        segColor.setHex(boost > 0.45 ? 0xff9f1c : 0xe64980);
        const inten = 1.25 + boost * 2.1;
        applyMat(this.neonLeftSegs[i], segColor, inten);
        applyMat(this.neonRightSegs[i], segColor, inten);
      }
      this.neonDominantColor.setHex(0xff7b33);
      applyMat(this.neonTopCrownMat, this.neonDominantColor, 2.1);
      for (const fm of this.neonFrontMats) applyMat(fm, this.neonDominantColor, 1.7);
      applyMat(this.neonTrayGlowMat, this.neonDominantColor, 1.4);
    } else if (state.phase === 'READY_TO_LAUNCH' || state.isPulling) {
      // Live Spring Tension Power-Bar: fills segments 0->5 from console up to the tall crown!
      const p = state.isPulling ? state.pullRatio : 0.15 + 0.1 * Math.sin(timeSec * 4.5);
      const hue = THREE.MathUtils.lerp(0.53, 0.03, Math.pow(p, 0.85));
      this.neonDominantColor.setHSL(hue, 0.92, 0.54);
      ambientStrength = 1.25 + p * 1.15;

      for (let i = 0; i < segCount; i++) {
        const segThreshold = i / segCount;
        const fill = THREE.MathUtils.clamp((p - segThreshold) / (1 / segCount + 0.06), 0, 1);
        const segHue = THREE.MathUtils.lerp(0.54, 0.02, Math.min(1, (i / segCount) * 0.85 + p * 0.25));
        segColor.setHSL(segHue, 0.92, 0.54);
        const inten = state.isPulling ? 0.85 + fill * 2.25 : 1.45 + 0.35 * Math.sin(timeSec * 4 - i * 0.45);
        applyMat(this.neonLeftSegs[i], segColor, inten);
        applyMat(this.neonRightSegs[i], segColor, inten);
      }
      applyMat(this.neonTopCrownMat, this.neonDominantColor, 1.55 + p * 1.4);
      for (const fm of this.neonFrontMats) applyMat(fm, this.neonDominantColor, 1.4 + p * 1.0);
      applyMat(this.neonTrayGlowMat, this.neonDominantColor, 1.2 + p * 0.8);
    } else if (state.phase === 'BALL_IN_PLAY') {
      // Focused electric blue/cyan pulse; accelerates into coral-gold heartbeat during dramatic slow-mo!
      const pulse = state.slowMoActive
        ? 0.5 + 0.5 * Math.sin(timeSec * 22)
        : 0.5 + 0.5 * Math.sin(timeSec * 5.2);
      this.neonDominantColor.setHex(state.slowMoActive ? 0xff6b6b : 0x38bdf8);
      ambientStrength = state.slowMoActive ? 2.0 : 1.35;

      for (let i = 0; i < segCount; i++) {
        const wave = 0.65 + 0.35 * Math.sin(timeSec * (state.slowMoActive ? 18 : 6.0) + i * 0.7);
        segColor.copy(this.neonDominantColor);
        applyMat(this.neonLeftSegs[i], segColor, (1.45 + pulse * 0.95) * wave);
        applyMat(this.neonRightSegs[i], segColor, (1.45 + pulse * 0.95) * wave);
      }
      applyMat(this.neonTopCrownMat, this.neonDominantColor, 1.8 + pulse * 0.7);
      for (const fm of this.neonFrontMats) applyMat(fm, this.neonDominantColor, 1.45);
      applyMat(this.neonTrayGlowMat, this.neonDominantColor, 1.25);
    } else if (state.stagedBetBalls > 0 || state.inFunnelBalls > 0) {
      // Feeding & Staged Ladder Mode: shifts color by ladder tier + crisp upward pulse wave on every "+1" drop!
      const lvl = Math.max(0, Math.min(5, state.ladderLevel));
      const isMax = lvl >= 5;
      if (isMax) {
        this.neonDominantColor.setHSL((timeSec * 0.55) % 1, 0.9, 0.56);
      } else {
        this.neonDominantColor.setHex(ladderHexes[lvl]);
      }
      ambientStrength = 1.45 + lvl * 0.14;

      for (let i = 0; i < segCount; i++) {
        const segNorm = i / (segCount - 1);
        const waveDist = this.neonFeedWave >= 0 ? Math.abs(segNorm - this.neonFeedWave) : 99;
        const waveHit = Math.max(0, 1 - waveDist * 3.4);
        if (isMax) {
          segColor.setHSL((timeSec * 0.55 - i * 0.09 + 1) % 1, 0.92, 0.58);
        } else {
          segColor.copy(this.neonDominantColor);
        }
        if (waveHit > 0.05) {
          segColor.lerp(new THREE.Color(0x99f6ff), waveHit * 0.85);
        }
        const inten = 1.65 + 0.25 * Math.sin(timeSec * 4.2 - i * 0.5) + waveHit * 2.1;
        applyMat(this.neonLeftSegs[i], segColor, inten);
        applyMat(this.neonRightSegs[i], segColor, inten);
      }
      const crownWave = this.neonFeedWave >= 0 ? Math.max(0, 1 - Math.abs(1.05 - this.neonFeedWave) * 3.5) : 0;
      applyMat(this.neonTopCrownMat, this.neonDominantColor, 1.8 + crownWave * 1.9);
      for (const fm of this.neonFrontMats) applyMat(fm, this.neonDominantColor, 1.6);
      applyMat(
        this.neonTrayGlowMat,
        state.hasUncollectedRewards ? new THREE.Color(0xffd43b) : this.neonDominantColor,
        state.hasUncollectedRewards ? 2.4 : 1.35,
      );
    } else {
      // Signature V3 Full-Height Jewel-Tone Arcade Gradient:
      // Warm Amber-Gold front/lower -> Electric Cyan upper playfield -> Vibrant Magenta-Pink tall tower & crown!
      const breathe = 0.85 + 0.15 * Math.sin(timeSec * 1.9);
      const idleWaypoints = [0xff7b14, 0xffaa26, 0x00d2ff, 0x26b5ff, 0xff3b9a, 0xff2680];
      const amber = new THREE.Color(idleWaypoints[0]);
      const pinkCrown = new THREE.Color(idleWaypoints[5]);
      this.neonDominantColor.setHex(idleWaypoints[2]).lerp(pinkCrown, 0.45 + 0.25 * Math.sin(timeSec * 0.65));
      ambientStrength = 1.42 * breathe;

      for (let i = 0; i < segCount; i++) {
        segColor.setHex(idleWaypoints[i]);
        const inten = (1.72 + 0.24 * Math.sin(timeSec * 2.2 - i * 0.55)) * breathe;
        applyMat(this.neonLeftSegs[i], segColor, inten);
        applyMat(this.neonRightSegs[i], segColor, inten);
      }
      applyMat(this.neonTopCrownMat, pinkCrown, 1.9 * breathe);
      for (const fm of this.neonFrontMats) applyMat(fm, amber, 1.82 * breathe);
      applyMat(
        this.neonTrayGlowMat,
        state.hasUncollectedRewards ? new THREE.Color(0xffb703) : amber,
        state.hasUncollectedRewards ? 2.15 + 0.2 * Math.sin(timeSec * 6) : 1.72 * breathe,
      );
    }

    return { color: this.neonDominantColor, intensity: ambientStrength };
  }

  public setFeederIntakeGlow(flash: number, active: boolean, timeSec: number): void {
    if (!this.feederLedMat) return;
    if (flash > 0.02) {
      this.feederLedMat.emissive.setHex(0x00e5ff);
      this.feederLedMat.color.setHex(0x007799);
      this.feederLedMat.emissiveIntensity = 1.6 + flash * 1.4;
    } else if (active) {
      const pulse = 0.78 + 0.22 * Math.sin(timeSec * 4.2);
      this.feederLedMat.emissive.setHex(0x00c8ff);
      this.feederLedMat.color.setHex(0x005577);
      this.feederLedMat.emissiveIntensity = 1.65 * pulse;
    } else {
      this.feederLedMat.emissive.setHex(0xff8c1a);
      this.feederLedMat.color.setHex(0x552a06);
      this.feederLedMat.emissiveIntensity = 0.65;
    }
  }

  public setPayoutSpoutGlow(active: boolean, tier: LaneTier, timeSec: number): void {
    if (!this.payoutSpoutLedMat) return;
    if (!active) {
      this.payoutSpoutLedMat.emissive.setHex(0xff9f1c);
      this.payoutSpoutLedMat.emissiveIntensity = 0.35;
      return;
    }
    const strobe = 0.72 + 0.28 * Math.sin(timeSec * 34);
    if (tier === 'rainbow') {
      const hue = (timeSec * 1.8) % 1;
      this.payoutSpoutLedMat.emissive.setHSL(hue, 0.95, 0.58);
      this.payoutSpoutLedMat.emissiveIntensity = 3.6 * strobe;
    } else if (tier === 'gold') {
      this.payoutSpoutLedMat.emissive.setHex(0xffd43b);
      this.payoutSpoutLedMat.emissiveIntensity = 3.4 * strobe;
    } else {
      this.payoutSpoutLedMat.emissive.setHex(0xff922b);
      this.payoutSpoutLedMat.emissiveIntensity = 3.0 * strobe;
    }
  }

  public updateHeadboard(data: HeadboardDisplayData, timeSec: number): void {
    this.headboard.update(data, timeSec);
  }

  public setBallMaterial(kind: BallMaterialKind): void {
    this.currentMaterial = kind;
    const mat = kind === 'steel' ? this.steelMat : this.ceramicMat;
    for (const entry of this.ballEntries.values()) {
      entry.mesh.material = mat;
    }
  }

  public triggerPinFlash(pinId: number, strength: number): void {
    if (pinId < 0 || pinId >= this.pinFlashIntensity.length) return;
    this.pinFlashIntensity[pinId] = Math.min(1, Math.max(this.pinFlashIntensity[pinId], strength));
  }

  public updatePlungerVisual(pullRatio: number, timeSec: number): void {
    this.currentPullRatio = pullRatio;
    const maxTravel = 6.6;
    const trembleAmp = pullRatio > 0.45 ? (pullRatio - 0.45) * 0.16 : 0;
    const trembleX = Math.sin(timeSec * 82) * trembleAmp;
    const trembleY = Math.cos(timeSec * 67) * trembleAmp * 0.6;

    this.plungerRodAnchor.position.set(
      this.layout.launchLaneCenterX + trembleX,
      this.plungerBaseY - pullRatio * maxTravel + trembleY,
      0.72,
    );

    const scaleY = 1.0 + pullRatio * 0.7;
    this.plungerSpringAnchor.scale.set(1 - pullRatio * 0.06, scaleY, 1 - pullRatio * 0.06);
  }

  public syncBalls(liveBalls: LiveBallState[]): void {
    const activeIds = new Set<number>();
    const activeMat = this.currentMaterial === 'steel' ? this.steelMat : this.ceramicMat;

    for (const b of liveBalls) {
      activeIds.add(b.id);
      let entry = this.ballEntries.get(b.id);
      if (!entry) {
        const mesh = new THREE.Mesh(this.ballGeo, activeMat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.position.set(b.x, b.y, MACHINE_CONFIG.ballRadius);
        this.group.add(mesh);

        const shadowMesh = new THREE.Mesh(this.ballShadowGeo, this.ballShadowMat);
        shadowMesh.position.set(b.x - 0.14, b.y - 0.16, 0.03);
        this.group.add(shadowMesh);

        entry = {
          mesh,
          shadowMesh,
          quat: new THREE.Quaternion(),
          prevX: b.x,
          prevY: b.y,
        };
        this.ballEntries.set(b.id, entry);
      }

      const dx = b.x - entry.prevX;
      const dy = b.y - entry.prevY;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.0005) {
        TEMP_AXIS.set(-dy / dist, dx / dist, 0);
        TEMP_DELTA_Q.setFromAxisAngle(TEMP_AXIS, dist / MACHINE_CONFIG.ballRadius);
        entry.quat.premultiply(TEMP_DELTA_Q);
        entry.mesh.quaternion.copy(entry.quat);
      }

      const yPos =
        b.inLaunchLane && Math.abs(b.vy) < 1 && b.y <= this.layout.ballSpawnPos.y + 0.5
          ? b.y - this.currentPullRatio * 6.2
          : b.y;

      entry.mesh.position.set(b.x, yPos, MACHINE_CONFIG.ballRadius);
      entry.shadowMesh.position.set(b.x - 0.14, yPos - 0.18, 0.03);
      entry.prevX = b.x;
      entry.prevY = b.y;
    }

    for (const [id, entry] of this.ballEntries) {
      if (!activeIds.has(id)) {
        this.group.remove(entry.mesh);
        this.group.remove(entry.shadowMesh);
        this.ballEntries.delete(id);
      }
    }
  }

  public updateSlotLights(
    lanes: LaneLightState[],
    spinHighlightIndex: number,
    winningSlotIndex: number,
    combo: number,
    timeSec: number,
    dt: number,
  ): void {
    let pinDirty = false;
    const baseColor = new THREE.Color(0xf4f7fc);
    const guardColor = new THREE.Color(0xffe094);
    const flashColor = new THREE.Color(0xffc32b);

    for (let i = 0; i < this.pinFlashIntensity.length; i++) {
      if (this.pinFlashIntensity[i] > 0.001) {
        this.pinFlashIntensity[i] = Math.max(0, this.pinFlashIntensity[i] - dt * 5.2);
        const rest = this.layout.pins[i].kind === 'guard' ? guardColor : baseColor;
        TEMP_COLOR.copy(rest).lerp(flashColor, this.pinFlashIntensity[i]);
        this.pinHeadMesh.setColorAt(i, TEMP_COLOR);
        pinDirty = true;
      }
    }
    if (pinDirty && this.pinHeadMesh.instanceColor) {
      this.pinHeadMesh.instanceColor.needsUpdate = true;
    }

    for (let i = 0; i < this.slots.length; i++) {
      const visual = this.slots[i];
      const lane = lanes[i];

      if (spinHighlightIndex >= 0) {
        const isCurrent = i === spinHighlightIndex;
        const isTrail = i === (spinHighlightIndex - 1 + this.slots.length) % this.slots.length;
        if (isCurrent) {
          visual.topLedMat.color.setHex(0xfff0b3);
          visual.topLedMat.emissive.setHex(0xff9f1c);
          visual.topLedMat.emissiveIntensity = 2.6;
          visual.glowWashMat.color.setHex(0xffa94d);
          visual.glowWashMat.opacity = 0.55;
        } else if (isTrail) {
          visual.topLedMat.color.setHex(0xff8787);
          visual.topLedMat.emissive.setHex(0xf06595);
          visual.topLedMat.emissiveIntensity = 1.1;
          visual.glowWashMat.color.setHex(0xf06595);
          visual.glowWashMat.opacity = 0.25;
        } else {
          visual.topLedMat.color.setHex(0x3a3d45);
          visual.topLedMat.emissive.setHex(0x000000);
          visual.topLedMat.emissiveIntensity = 0;
          visual.glowWashMat.opacity = 0;
        }
        this.updateSlotNumeral(visual, '', 'off');
        continue;
      }

      if (!lane.lit) {
        visual.topLedMat.color.setHex(0x3a3d45);
        visual.topLedMat.emissive.setHex(0x000000);
        visual.topLedMat.emissiveIntensity = 0;
        visual.glowWashMat.opacity = 0;
        this.updateSlotNumeral(visual, '', 'off');
        continue;
      }

      const isWinner = i === winningSlotIndex;
      const pulse = isWinner
        ? 0.65 + 0.35 * Math.sin(timeSec * 28)
        : 0.88 + 0.12 * Math.sin(timeSec * 4.2 + i * 0.7);

      if (lane.tier === 'rainbow') {
        const hue = (timeSec * 0.65 + i * 0.08) % 1;
        TEMP_COLOR.setHSL(hue, 0.98, 0.54);
        visual.topLedMat.color.copy(TEMP_COLOR).multiplyScalar(0.5);
        visual.topLedMat.emissive.copy(TEMP_COLOR);
        visual.topLedMat.emissiveIntensity = (isWinner ? 2.6 : 2.0) * pulse;
        visual.glowWashMat.color.copy(TEMP_COLOR);
        visual.glowWashMat.opacity = isWinner ? 0.85 : 0.58;
      } else if (lane.tier === 'gold') {
        visual.topLedMat.color.setHex(0x885500);
        visual.topLedMat.emissive.setHex(0xffae00);
        visual.topLedMat.emissiveIntensity = (isWinner ? 2.6 : 1.95) * pulse;
        visual.glowWashMat.color.setHex(0xffb703);
        visual.glowWashMat.opacity = isWinner ? 0.82 : 0.54;
      } else if (lane.multiplier <= 1) {
        visual.topLedMat.color.setHex(0x164e63);
        visual.topLedMat.emissive.setHex(0x38bdf8);
        visual.topLedMat.emissiveIntensity = (isWinner ? 2.4 : 1.55) * pulse;
        visual.glowWashMat.color.setHex(0x38bdf8);
        visual.glowWashMat.opacity = isWinner ? 0.65 : 0.32;
      } else {
        visual.topLedMat.color.setHex(0x881428);
        visual.topLedMat.emissive.setHex(0xff385c);
        visual.topLedMat.emissiveIntensity = (isWinner ? 2.5 : 1.75) * pulse;
        visual.glowWashMat.color.setHex(0xff4769);
        visual.glowWashMat.opacity = isWinner ? 0.72 : 0.38;
      }

      this.updateSlotNumeral(visual, `×${lane.multiplier}`, lane.tier);
    }

    for (let s = 0; s < this.sideLedMats.length; s++) {
      const mat = this.sideLedMats[s];
      if (winningSlotIndex >= 0) {
        const hue = (timeSec * 1.4 + s * 0.35) % 1;
        mat.emissive.setHSL(hue, 0.88, 0.58);
        mat.emissiveIntensity = 2.2 + Math.sin(timeSec * 24) * 0.55;
      } else if (combo >= 2) {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 5 + s * Math.PI);
        mat.emissive.setRGB(1.0, 0.78 + pulse * 0.12, 0.42);
        mat.emissiveIntensity = 1.85 + pulse * 0.35;
      } else {
        mat.emissive.setHex(0xffe6bd);
        mat.emissiveIntensity = 1.4;
      }
    }
  }

  private updateSlotNumeral(visual: SlotVisual, text: string, tier: LaneTier): void {
    if (visual.lastText === text && visual.lastTier === tier) return;
    visual.lastText = text;
    visual.lastTier = tier;

    const ctx = visual.numCanvas.getContext('2d')!;
    const w = visual.numCanvas.width;
    const h = visual.numCanvas.height;
    ctx.clearRect(0, 0, w, h);

    if (!text) {
      visual.numMesh.visible = false;
      visual.numTex.needsUpdate = true;
      return;
    }

    visual.numMesh.visible = true;
    // High-contrast recessed dark badge pill + blazing luminous multiplier numeral (100% readable at a glance!)
    ctx.save();
    ctx.fillStyle = 'rgba(14, 15, 18, 0.88)';
    ctx.strokeStyle =
      tier === 'rainbow' ? '#66e3ff' : tier === 'gold' ? '#ffd43b' : '#ff758f';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.roundRect(14, 18, w - 28, h - 36, 26);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle =
      tier === 'rainbow' ? '#a5f3fc' : tier === 'gold' ? '#ffe066' : '#ffd6e0';
    ctx.font = text.length >= 3 ? '900 72px "Consolas", "Segoe UI", sans-serif' : '900 84px "Consolas", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 2);
    ctx.restore();

    visual.numTex.needsUpdate = true;
  }
}
