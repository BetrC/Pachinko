import * as THREE from 'three';
import type { BoardLayout } from '../config/boardLayout';
import { MACHINE_CONFIG, type BallMaterialKind } from '../config/machineConfig';
import type { LaneTier, RoundPhase } from '../core/types';
import type { LoadedPachinkoAssets } from './assetLoader';

/** Real 3D steel ball tumbling & rolling down the sloped rectangular feeder basin into the sensor hole! */
interface FunnelPhysicsBall {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  delay: number;
  fallingInHole: boolean;
  age: number;
}

/** Mini floating "+1" pop sprite triggered each time a physical ball drops through the basin hole */
interface HolePlusOnePop {
  sprite: THREE.Sprite;
  age: number;
  life: number;
  startPos: THREE.Vector3;
}

/** Real gravity-driven bouncing steel ball pouring out of LowerSpoutMouth into the protruding Payout Tray! */
interface PayoutPhysicsBall {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  floorZ: number;
  bounces: number;
  age: number;
  tier: LaneTier;
}

/** Reward steel ball arcing from the lower Payout Tray into the player's own left Basket during hand scoop! */
interface CollectArcBall {
  mesh: THREE.Mesh;
  progress: number;
  duration: number;
  startPos: THREE.Vector3;
  ctrlPos: THREE.Vector3;
  endPos: THREE.Vector3;
}

interface TraySpark {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  size: number;
  color: THREE.Color;
}

const MAX_BASKET_VISUAL_BALLS = 140;
const MAX_PAYOUT_VISUAL_BALLS = 180;
const MAX_ACTIVE_PAYOUT_ARCS = 42;
const MAX_TRAY_SPARKS = 64;

const BASIN_X0 = -8.6;
const BASIN_X1 = -0.4;
const BASIN_HOLE_X = -1.75;
const BASIN_HOLE_R = 0.98;

const BASKET_CX = -14.8;
const BASKET_CY = -32.55;
const TRAY_CX = 0.0;
const TRAY_CY = -42.0;
const START_BTN_X = 15.65;
const FEED1_BTN_X = 1.75;
const FEED5_BTN_X = 5.85;
const DECK_BET_OLED_X = 10.75;

const TEMP_MAT4 = new THREE.Matrix4();
const TEMP_POS = new THREE.Vector3();
const TEMP_AXIS = new THREE.Vector3();
const TEMP_DQ = new THREE.Quaternion();
const ONE_SCALE = new THREE.Vector3(1, 1, 1);
const SPARK_SCALE = new THREE.Vector3(1, 1, 1);
const IDENTITY_Q = new THREE.Quaternion();

/**
 * Scheme-1 Front Hardware with Real 3D Sloped Rectangular Drop-In Feeder Basin:
 * 1. Left Amber Basket (`已有珠篮`): Player's own stock balls (`basketBalls`)
 * 2. Center Sloped Rectangular Feeder Basin (`放珠斗`):
 *    - Drop 1 or 5+ real steel balls onto the sloped metal basin
 *    - Genuine 3D gravity + V-sloped floor acceleration + ball-vs-ball collisions
 *    - Fires `onFunnelBallEntered` at the EXACT frame each steel ball drops through the glowing sensor hole!
 *    - Clean backlit tactile `+1 放珠` & `+5 连投` buttons with top-mounted high-contrast labels + big `开始 PLAY` button
 * 3. Separate Lower Protruding Payout Basin (`出珠接珠盘`):
 *    - Independent `payoutTrayBalls` steel-ball mound, cascading bounce waterfall, golden sparks & floating `+N 珠` ticker
 */
export class BasketAndTray {
  public readonly apronGroup = new THREE.Group();
  public readonly feederHitMesh: THREE.Mesh;
  public readonly feed5HitMesh: THREE.Mesh;
  public readonly startButtonHitMesh: THREE.Mesh;
  public readonly payoutTrayHitMesh: THREE.Mesh;
  public readonly basketHitMesh: THREE.Mesh;

  // Spatial anchors aligned with V3 40cm Blender cabinet & HandsController
  public readonly basketCenter = new THREE.Vector3(BASKET_CX, BASKET_CY, 1.8);
  public readonly feederDropPos = new THREE.Vector3(-5.8, -32.05, 4.7);
  public readonly startBtnPos = new THREE.Vector3(START_BTN_X, -32.05, 3.47);
  public readonly payoutTrayCenter = new THREE.Vector3(TRAY_CX, TRAY_CY, -1.55);

  private readonly basinCenterY: number;
  private readonly basinY0: number;
  private readonly basinY1: number;

  private readonly startCapGroup = new THREE.Group();
  private readonly startCapMat: THREE.MeshStandardMaterial;

  private readonly feed1CapGroup = new THREE.Group();
  private readonly feed1CapMat: THREE.MeshStandardMaterial;
  private readonly feed5CapGroup = new THREE.Group();
  private readonly feed5CapMat: THREE.MeshStandardMaterial;

  private feed1PressAnim = 0;
  private feed5PressAnim = 0;
  private startPressAnim = 0;
  private readonly deckBtnBaseZ = 3.50;
  private readonly startBaseZ = 3.47;

  // Left Own Basket instanced steel balls
  private readonly basketInstancedBalls: THREE.InstancedMesh;
  private readonly basketPositions: THREE.Vector3[] = [];
  private readonly basketRippleAmp: Float32Array;
  private displayedBasketCount = 0;

  // Real 3D sloped rectangular feeder basin balls & "+1" hole pops
  private readonly funnelBalls: FunnelPhysicsBall[] = [];
  private readonly holePops: HolePlusOnePop[] = [];
  private readonly plusOneTex: THREE.CanvasTexture;
  private onFunnelBallEntered: (() => void) | null = null;
  private feederIntakeFlash = 0;

  // Lower Protruding Separate Payout Tray instanced balls + physics waterfall + sparks + ticker
  private readonly payoutInstancedBalls: THREE.InstancedMesh;
  private readonly payoutPositions: THREE.Vector3[] = [];
  private readonly payoutRippleAmp: Float32Array;
  private displayedPayoutCount = 0;
  private readonly payoutSpoutExit = new THREE.Vector3(TRAY_CX, -36.75, 0.48);
  private readonly payoutSpoutLight: THREE.PointLight;
  private readonly payoutBalls: PayoutPhysicsBall[] = [];
  private readonly collectArcBalls: CollectArcBall[] = [];

  private readonly sparkPool: TraySpark[] = [];
  private readonly sparkMesh: THREE.InstancedMesh;

  private readonly tickerSprite: THREE.Sprite;
  private readonly tickerCanvas: HTMLCanvasElement;
  private readonly tickerTex: THREE.CanvasTexture;
  private tickerCount = 0;
  private tickerSubtitle = '';
  private tickerTier: LaneTier = 'normal';
  private tickerVisibleTimer = 0;
  private tickerPopAnim = 0;
  private payoutLightFlash = 0;

  public readonly collectPromptSprite: THREE.Sprite;
  private readonly collectPromptCanvas: HTMLCanvasElement;
  private readonly collectPromptTex: THREE.CanvasTexture;
  private lastCollectPromptCount = -1;

  private readonly deckBetCanvas: HTMLCanvasElement;
  private readonly deckBetTex: THREE.CanvasTexture;
  private lastDeckBetSig = '';
  private activeBetBalls = 0;
  private inLobbyMode = false;

  private readonly steelMat: THREE.MeshPhysicalMaterial;
  private readonly ceramicMat: THREE.MeshPhysicalMaterial;
  private readonly ballGeo: THREE.SphereGeometry;

  private currentMaterial: BallMaterialKind = 'steel';
  private currentPhase: RoundPhase = 'IDLE';
  private stagedBetBalls = 0;
  private inFunnelCount = 0;
  private payoutTrayLogicalCount = 0;

  constructor(layout: BoardLayout, assets: LoadedPachinkoAssets) {
    const apronCy = layout.bottomY - 4.2; // -32.2
    const deckY = apronCy + 0.15;         // -32.05
    this.basinCenterY = deckY;
    this.basinY0 = deckY - 2.1;
    this.basinY1 = deckY + 2.1;
    this.feederDropPos.set(-5.8, deckY, 4.7);
    this.startBtnPos.set(START_BTN_X, deckY, this.startBaseZ);

    this.ballGeo = new THREE.SphereGeometry(MACHINE_CONFIG.ballRadius * 0.96, 24, 18);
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
      envMapIntensity: 1.05,
    });

    this.plusOneTex = this.createPlusOnePopTexture();

    this.payoutSpoutLight = new THREE.PointLight(0xffc947, 5.0, 24, 1.35);
    this.payoutSpoutLight.position.set(TRAY_CX, -38.2, 2.2);
    this.apronGroup.add(this.payoutSpoutLight);

    // 1. Center Sloped Rectangular Feeder Basin hit box + clear top-labeled "+1 放珠" & "+5 连投" backlit buttons!
    const feederBtns = this.buildFeederButtons(deckY, assets);
    this.feed1CapMat = feederBtns.feed1CapMat;
    this.feed5CapMat = feederBtns.feed5CapMat;
    this.feederHitMesh = feederBtns.feederHit;
    this.feed5HitMesh = feederBtns.feed5Hit;

    // 2. Right-center big glowing "开始 / PLAY" hero button
    const startRes = this.buildStartHeroButton(deckY, assets);
    this.startCapMat = startRes.capMat;
    this.startButtonHitMesh = startRes.hitMesh;

    // 3. Left Amber Basket ("已有珠篮")
    this.basketHitMesh = this.buildBasketHit();
    this.basketInstancedBalls = this.buildBasketBalls();
    this.basketRippleAmp = new Float32Array(MAX_BASKET_VISUAL_BALLS);

    // 4. Lower Protruding Separate Payout Basin ("出珠接珠盘")
    this.payoutTrayHitMesh = this.buildPayoutTrayHit();
    this.payoutInstancedBalls = this.buildPayoutTrayBalls();
    this.payoutRippleAmp = new Float32Array(MAX_PAYOUT_VISUAL_BALLS);
    this.sparkMesh = this.buildTraySparks();

    const ticker = this.buildPayoutTicker();
    this.tickerSprite = ticker.sprite;
    this.tickerCanvas = ticker.canvas;
    this.tickerTex = ticker.tex;

    const prompt = this.buildCollectPrompt();
    this.collectPromptSprite = prompt.sprite;
    this.collectPromptCanvas = prompt.canvas;
    this.collectPromptTex = prompt.tex;

    const deckBet = this.buildDeckBetOled(deckY);
    this.deckBetCanvas = deckBet.canvas;
    this.deckBetTex = deckBet.tex;
    this.redrawDeckBetOled();
  }

  public setFunnelBallEnteredHandler(handler: () => void): void {
    this.onFunnelBallEntered = handler;
  }

  private basinFloorZ(x: number, y: number): number {
    return 2.38 + Math.abs(x - BASIN_HOLE_X) * 0.115 + Math.abs(y - this.basinCenterY) * 0.145;
  }

  private buildFeederButtons(
    deckY: number,
    assets: LoadedPachinkoAssets,
  ): {
    feed1CapMat: THREE.MeshStandardMaterial;
    feed5CapMat: THREE.MeshStandardMaterial;
    feederHit: THREE.Mesh;
    feed5Hit: THREE.Mesh;
  } {
    // Crisp laser-etched typography directly on the aluminum deck rims + subtle ramp chevron cue!
    this.mountFlushEngraving('已有珠篮', '#f3eadb', BASKET_CX, -28.60, 3.56, 4.8, 0.78);
    this.mountFlushEngraving('放珠区 · 落洞+1', '#101318', -4.5, deckY + 2.52, 3.57, 7.2, 0.80);
    this.mountRampChevrons(-5.2, deckY, 3.06);

    const mountTactileButton = (
      bx: number,
      capGroup: THREE.Group,
      mainText: string,
      subText: string,
      capHex: number,
      emissiveHex: number,
    ): THREE.MeshStandardMaterial => {
      const scale = 1.16;
      const btnUnit = assets.buttonUnit.scene.clone(true);
      const bezel = btnUnit.getObjectByName('ButtonBezel');
      const cap = btnUnit.getObjectByName('ButtonCap');
      if (!bezel || !cap) {
        throw new Error('button_unit.glb is missing ButtonBezel or ButtonCap');
      }

      const btnY = deckY - 0.95;
      const bezelWrap = new THREE.Group();
      bezelWrap.position.set(bx, btnY, this.deckBtnBaseZ);
      bezelWrap.scale.setScalar(scale);
      bezelWrap.rotation.x = Math.PI / 2;
      bezelWrap.add(bezel);
      this.apronGroup.add(bezelWrap);

      capGroup.position.set(bx, btnY, this.deckBtnBaseZ);
      capGroup.scale.setScalar(scale);

      const capRot = new THREE.Group();
      capRot.rotation.x = Math.PI / 2;
      // Matte satin PBT keycap finish: ZERO blinding glare, razor-sharp legibility!
      const capMat = new THREE.MeshStandardMaterial({
        color: capHex,
        roughness: 0.76,
        metalness: 0.0,
        envMapIntensity: 0.25,
        emissive: new THREE.Color(emissiveHex),
        emissiveIntensity: 0.14,
      });
      cap.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.material = capMat;
          o.castShadow = true;
        }
      });
      capRot.add(cap);
      capGroup.add(capRot);

      const labelTex = this.createCapLabelTexture(mainText, subText, 110, 54);
      const labelPlate = new THREE.Mesh(
        new THREE.CircleGeometry(1.24, 32),
        new THREE.MeshBasicMaterial({ map: labelTex, transparent: true, depthWrite: false }),
      );
      labelPlate.position.set(0, 0, 0.935);
      capGroup.add(labelPlate);

      this.apronGroup.add(capGroup);
      return capMat;
    };

    const feed1CapMat = mountTactileButton(FEED1_BTN_X, this.feed1CapGroup, '+1', '放珠', 0xdcd5c9, 0xe8b566);
    const feed5CapMat = mountTactileButton(FEED5_BTN_X, this.feed5CapGroup, '+5', '连投', 0xe8c789, 0xe88a33);

    // Wide invisible hit box covering BOTH the sloped rectangular basin AND the "+1 放珠" button (expanded downward for easier tapping!)
    const feederHit = new THREE.Mesh(
      new THREE.BoxGeometry(12.6, 8.2, 2.8),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    feederHit.position.set(-2.9, deckY - 1.1, 4.1);
    this.apronGroup.add(feederHit);

    // Dedicated hit box for the "+5 连投" button (enlarged for comfortable mobile tapping)
    const feed5Hit = new THREE.Mesh(
      new THREE.CylinderGeometry(2.5, 2.5, 2.4, 18),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    feed5Hit.rotation.x = Math.PI / 2;
    feed5Hit.position.set(FEED5_BTN_X, deckY - 0.95, 4.2);
    this.apronGroup.add(feed5Hit);

    return { feed1CapMat, feed5CapMat, feederHit, feed5Hit };
  }

  private mountRampChevrons(x: number, y: number, z: number): void {
    // Clean etched directional chevrons ("»  »  »") sloped along the feeder ramp pointing straight to the drop hole!
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 160;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 512, 160);
    ctx.strokeStyle = 'rgba(20, 26, 34, 0.42)';
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const cx of [120, 240, 360]) {
      ctx.beginPath();
      ctx.moveTo(cx - 26, 36);
      ctx.lineTo(cx + 18, 80);
      ctx.lineTo(cx - 26, 124);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 1.75),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
    );
    plate.position.set(x, y, z);
    plate.rotation.y = THREE.MathUtils.degToRad(6.6);
    this.apronGroup.add(plate);
  }

  private mountFlushEngraving(
    text: string,
    color: string,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
  ): void {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 512, 64);

    ctx.fillStyle = color;
    ctx.font = '900 36px "Microsoft YaHei", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 34);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
    );
    plate.position.set(x, y, z);
    this.apronGroup.add(plate);
  }

  private buildStartHeroButton(
    deckY: number,
    assets: LoadedPachinkoAssets,
  ): { capMat: THREE.MeshStandardMaterial; hitMesh: THREE.Mesh } {
    const bx = START_BTN_X;
    const by = deckY - 0.95;
    const scale = 1.66;

    const btnUnit = assets.buttonUnit.scene.clone(true);
    const bezel = btnUnit.getObjectByName('ButtonBezel');
    const cap = btnUnit.getObjectByName('ButtonCap');
    if (!bezel || !cap) {
      throw new Error('button_unit.glb is missing ButtonBezel or ButtonCap');
    }

    const bezelWrap = new THREE.Group();
    bezelWrap.position.set(bx, by, this.startBaseZ);
    bezelWrap.scale.setScalar(scale);
    bezelWrap.rotation.x = Math.PI / 2;
    bezelWrap.add(bezel);
    this.apronGroup.add(bezelWrap);

    this.startCapGroup.position.set(bx, by, this.startBaseZ);
    this.startCapGroup.scale.setScalar(scale);

    const capRot = new THREE.Group();
    capRot.rotation.x = Math.PI / 2;
    const capMat = new THREE.MeshStandardMaterial({
      color: 0xe6cfa2,
      roughness: 0.68,
      metalness: 0.0,
      envMapIntensity: 0.28,
      emissive: new THREE.Color(0xff841f),
      emissiveIntensity: 0.32,
    });
    cap.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.material = capMat;
        o.castShadow = true;
      }
    });
    capRot.add(cap);
    this.startCapGroup.add(capRot);

    const labelTex = this.createCapLabelTexture('开始', 'PLAY', 68, 34);
    const labelPlate = new THREE.Mesh(
      new THREE.CircleGeometry(1.18, 32),
      new THREE.MeshBasicMaterial({ map: labelTex, transparent: true, depthWrite: false }),
    );
    labelPlate.position.set(0, 0, 0.935);
    this.startCapGroup.add(labelPlate);

    const hitMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(3.3, 3.3, 2.2, 18),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hitMesh.rotation.x = Math.PI / 2;
    hitMesh.position.set(0, 0, 0.65);
    this.startCapGroup.add(hitMesh);

    this.apronGroup.add(this.startCapGroup);
    return { capMat, hitMesh };
  }

  private createCapLabelTexture(
    mainText: string,
    subText: string,
    mainSize: number,
    subSize: number,
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);
    ctx.fillStyle = '#0e0a07';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${mainSize}px "Microsoft YaHei", "Segoe UI", sans-serif`;
    ctx.fillText(mainText, 128, 98);
    ctx.font = `900 ${subSize}px "Microsoft YaHei", "Consolas", sans-serif`;
    ctx.fillStyle = '#2d1605';
    ctx.fillText(subText, 128, 174);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  private createPlusOnePopTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 96;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 160, 96);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 62px "Consolas", "Segoe UI", sans-serif';
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#0e141c';
    ctx.strokeText('+1', 80, 50);
    ctx.fillStyle = '#66e3ff';
    ctx.fillText('+1', 80, 50);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildBasketHit(): THREE.Mesh {
    const hitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(9.8, 7.2, 4.0),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hitMesh.position.set(BASKET_CX, BASKET_CY, 2.2);
    this.apronGroup.add(hitMesh);
    return hitMesh;
  }

  private buildPayoutTrayHit(): THREE.Mesh {
    // Generous hitbox covering the full lower payout tray, steel ball mound, AND floating "点击下盘收珠入篮" prompt
    const hitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(21.0, 9.2, 6.8),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hitMesh.position.set(TRAY_CX, TRAY_CY - 1.0, 1.0);
    this.apronGroup.add(hitMesh);
    return hitMesh;
  }

  private buildBasketBalls(): THREE.InstancedMesh {
    const r = MACHINE_CONFIG.ballRadius * 0.94;
    const dx = r * 1.98;
    const dy = r * 1.72;
    const cx = BASKET_CX;
    const cy = BASKET_CY;

    const rawPts: Array<{ x: number; y: number; z: number; sortKey: number }> = [];
    for (let layer = 0; layer < 4; layer++) {
      const lx = (layer % 2) * r * 0.92;
      const ly = (layer % 2) * r * 0.78;
      for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 8; col++) {
          const hexX = (row % 2) * (dx * 0.5);
          const seed = col * 13.7 + row * 7.3 + layer * 19.1;
          const x = cx - 4.0 + col * dx + hexX + lx + Math.sin(seed) * 0.12;
          const y = cy - 2.6 + row * dy + ly + Math.cos(seed * 1.3) * 0.11;
          const z = 0.70 + r + layer * (r * 1.42) + Math.sin(seed * 0.7) * 0.05;
          if (Math.abs(x - cx) < 3.95 && Math.abs(y - cy) < 2.75 && z < 3.45) {
            const sortKey = layer * 100 + Math.abs(x - cx) * 2.5 + (y - cy) * 1.8;
            rawPts.push({ x, y, z, sortKey });
          }
        }
      }
    }
    rawPts.sort((a, b) => a.sortKey - b.sortKey);
    for (const pt of rawPts.slice(0, MAX_BASKET_VISUAL_BALLS)) {
      this.basketPositions.push(new THREE.Vector3(pt.x, pt.y, pt.z));
    }

    const inst = new THREE.InstancedMesh(this.ballGeo, this.steelMat, MAX_BASKET_VISUAL_BALLS);
    inst.count = 0;
    inst.frustumCulled = false;
    inst.castShadow = true;
    inst.receiveShadow = true;
    this.apronGroup.add(inst);
    return inst;
  }

  private buildPayoutTrayBalls(): THREE.InstancedMesh {
    const r = MACHINE_CONFIG.ballRadius * 0.94;
    const dx = r * 1.98;
    const dy = r * 1.72;
    const cx = TRAY_CX;
    const cy = TRAY_CY;
    const floorZ = -1.90;

    const rawPts: Array<{ x: number; y: number; z: number; sortKey: number }> = [];
    for (let layer = 0; layer < 4; layer++) {
      const lx = (layer % 2) * r * 0.92;
      const ly = (layer % 2) * r * 0.78;
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 13; col++) {
          const hexX = (row % 2) * (dx * 0.5);
          const seed = col * 11.3 + row * 17.9 + layer * 23.1;
          const x = cx - 7.4 + col * dx + hexX + lx + Math.sin(seed) * 0.14;
          const y = cy - 2.3 + row * dy + ly + Math.cos(seed * 1.4) * 0.13;
          const mound = Math.max(0, 1 - Math.abs(x - cx) / 7.5) * 0.55;
          const z = floorZ + r + layer * (r * 1.38) + mound * 0.45 + Math.sin(seed * 0.9) * 0.05;
          if (Math.abs(x - cx) < 7.45 && Math.abs(y - cy) < 2.45 && z < 0.85) {
            const sortKey = layer * 100 + Math.hypot(x - cx, (y - cy) * 1.6);
            rawPts.push({ x, y, z, sortKey });
          }
        }
      }
    }
    rawPts.sort((a, b) => a.sortKey - b.sortKey);
    for (const pt of rawPts.slice(0, MAX_PAYOUT_VISUAL_BALLS)) {
      this.payoutPositions.push(new THREE.Vector3(pt.x, pt.y, pt.z));
    }

    const inst = new THREE.InstancedMesh(this.ballGeo, this.steelMat, MAX_PAYOUT_VISUAL_BALLS);
    inst.count = 0;
    inst.frustumCulled = false;
    inst.castShadow = true;
    inst.receiveShadow = true;
    this.apronGroup.add(inst);
    return inst;
  }

  private buildTraySparks(): THREE.InstancedMesh {
    const geo = new THREE.OctahedronGeometry(0.24, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const inst = new THREE.InstancedMesh(geo, mat, MAX_TRAY_SPARKS);
    inst.frustumCulled = false;
    for (let i = 0; i < MAX_TRAY_SPARKS; i++) {
      this.sparkPool.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.25,
        size: 1,
        color: new THREE.Color(0xffd43b),
      });
      TEMP_MAT4.makeScale(0, 0, 0);
      inst.setMatrixAt(i, TEMP_MAT4);
      inst.setColorAt(i, new THREE.Color(0xffd43b));
    }
    this.apronGroup.add(inst);
    return inst;
  }

  private buildPayoutTicker(): {
    sprite: THREE.Sprite;
    canvas: HTMLCanvasElement;
    tex: THREE.CanvasTexture;
  } {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 192;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: false,
        toneMapped: false,
      }),
    );
    // Sleek compact payout ticker cleanly positioned to the right of the lower payout tray (zero overlap with START button!)
    sprite.position.set(11.2, -41.6, 0.9);
    sprite.scale.set(7.8, 2.9, 1);
    sprite.visible = false;
    this.apronGroup.add(sprite);
    return { sprite, canvas, tex };
  }

  private buildCollectPrompt(): {
    sprite: THREE.Sprite;
    canvas: HTMLCanvasElement;
    tex: THREE.CanvasTexture;
  } {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 112;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: false,
        toneMapped: false,
      }),
    );
    sprite.position.set(TRAY_CX, -40.2, 2.5);
    sprite.scale.set(10.6, 2.3, 1);
    sprite.visible = false;
    this.apronGroup.add(sprite);
    return { sprite, canvas, tex };
  }

  private redrawCollectPrompt(count: number): void {
    const ctx = this.collectPromptCanvas.getContext('2d')!;
    const w = this.collectPromptCanvas.width;
    const h = this.collectPromptCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.save();
    ctx.fillStyle = 'rgba(18, 16, 14, 0.88)';
    ctx.strokeStyle = '#ffd43b';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(14, 14, w - 28, h - 28, 42);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffe066';
    ctx.font = '900 38px "Microsoft YaHei", "Segoe UI", sans-serif';
    ctx.fillText(`点击下盘收珠入篮 (+${count} 珠)`, w / 2, h / 2 + 2);
    ctx.restore();

    this.collectPromptTex.needsUpdate = true;
  }

  private redrawPayoutTicker(): void {
    const ctx = this.tickerCanvas.getContext('2d')!;
    const w = this.tickerCanvas.width;
    const h = this.tickerCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.save();
    // Sleek dark-glass industrial pill backdrop (94% opacity so neon strip behind never bleeds through!)
    ctx.fillStyle = 'rgba(10, 10, 12, 0.94)';
    ctx.strokeStyle = this.tickerTier === 'rainbow' ? '#66d9e8' : 'rgba(255, 208, 70, 0.86)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(22, 10, w - 44, h - 20, 28);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (this.tickerSubtitle) {
      ctx.font = '800 30px "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#ffe294';
      ctx.fillText(this.tickerSubtitle, w / 2, 48);
    }

    const mainText = `+${this.tickerCount} 珠`;
    ctx.font = '900 84px "Consolas", "Microsoft YaHei", sans-serif';
    const grad = ctx.createLinearGradient(0, 76, 0, 162);
    if (this.tickerTier === 'rainbow') {
      grad.addColorStop(0, '#ff9de2');
      grad.addColorStop(0.5, '#ffe066');
      grad.addColorStop(1, '#66d9e8');
    } else if (this.tickerTier === 'gold') {
      grad.addColorStop(0, '#fff9db');
      grad.addColorStop(1, '#ffa94d');
    } else {
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(1, '#ffd43b');
    }
    ctx.fillStyle = grad;
    ctx.fillText(mainText, w / 2, 126);
    ctx.restore();

    this.tickerTex.needsUpdate = true;
  }

  public setBallMaterial(kind: BallMaterialKind): void {
    this.currentMaterial = kind;
    const mat = kind === 'steel' ? this.steelMat : this.ceramicMat;
    this.basketInstancedBalls.material = mat;
    this.payoutInstancedBalls.material = mat;
    for (const fb of this.funnelBalls) fb.mesh.material = mat;
    for (const pb of this.payoutBalls) pb.mesh.material = mat;
    for (const cb of this.collectArcBalls) cb.mesh.material = mat;
  }

  private buildDeckBetOled(deckY: number): {
    canvas: HTMLCanvasElement;
    tex: THREE.CanvasTexture;
  } {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 192;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;

    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(5.15, 4.55),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }),
    );
    plate.position.set(DECK_BET_OLED_X, deckY - 0.95, 3.60);
    this.apronGroup.add(plate);
    return { canvas, tex };
  }

  private redrawDeckBetOled(): void {
    const displayBet = this.activeBetBalls > 0 ? this.activeBetBalls : this.stagedBetBalls;
    const totalQueued = displayBet + this.inFunnelCount;
    const sig = `${this.currentPhase}|${displayBet}|${this.inFunnelCount}`;
    if (sig === this.lastDeckBetSig) return;
    this.lastDeckBetSig = sig;

    const ctx = this.deckBetCanvas.getContext('2d')!;
    const w = this.deckBetCanvas.width;
    const h = this.deckBetCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const ready = totalQueued >= MACHINE_CONFIG.minBet;
    ctx.save();
    ctx.fillStyle = '#090b10';
    ctx.strokeStyle = ready ? 'rgba(81, 207, 102, 0.9)' : 'rgba(255, 169, 77, 0.72)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.roundRect(8, 8, w - 16, h - 16, 24);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '900 30px "Microsoft YaHei", sans-serif';
    ctx.fillText('已投珠数', w / 2, 42);

    const valStr = displayBet < 10 ? `0${displayBet}` : String(displayBet);
    ctx.font = '900 80px "Consolas", monospace';
    ctx.fillStyle = ready ? '#51cf66' : '#ff922b';
    ctx.fillText(valStr, w / 2, 106);

    const sub =
      this.inFunnelCount > 0
        ? `滚入中 +${this.inFunnelCount}`
        : this.activeBetBalls > 0
          ? '本局已锁注'
          : ready
            ? '可点开始!'
            : `还差 ${MACHINE_CONFIG.minBet - totalQueued} 珠`;
    ctx.font = '800 26px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = this.inFunnelCount > 0 ? '#66e3ff' : ready ? '#8ce99a' : '#ffc078';
    ctx.fillText(sub, w / 2, 158);
    ctx.restore();

    this.deckBetTex.needsUpdate = true;
  }

  public setLobbyMode(inLobby: boolean): void {
    this.inLobbyMode = inLobby;
    if (inLobby) {
      this.collectPromptSprite.visible = false;
      this.tickerSprite.visible = false;
    }
  }

  public setState(
    phase: RoundPhase,
    stagedBetBalls: number,
    inFunnelCount: number,
    activeBetBalls = 0,
  ): void {
    this.currentPhase = phase;
    this.stagedBetBalls = stagedBetBalls;
    this.inFunnelCount = inFunnelCount;
    this.activeBetBalls = activeBetBalls;
    this.redrawDeckBetOled();
  }

  public getFeederIntakeFlash(): number {
    return this.feederIntakeFlash;
  }

  /**
   * Tosses `count` real 3D physical steel balls (1 or 5) into the sloped rectangular feeder basin!
   * They bounce, collide with each other, roll down the sloped floor, and each one triggers "+1"
   * on the exact frame it drops through the glowing circular sensor hole!
   */
  public spawnFunnelBalls(count: number, isBatch5: boolean): void {
    if (isBatch5) {
      this.feed5PressAnim = 1.0;
    } else {
      this.feed1PressAnim = 1.0;
    }

    const mat = this.currentMaterial === 'steel' ? this.steelMat : this.ceramicMat;
    const total = Math.max(1, Math.floor(count));

    for (let i = 0; i < total; i++) {
      const mesh = new THREE.Mesh(this.ballGeo, mat);
      mesh.castShadow = true;
      mesh.visible = false;

      // Spread toss landing spots naturally across the upper-left area of the sloped rectangular basin
      const startX = -8.2 + Math.random() * 2.8;
      const startY = this.basinCenterY + (Math.random() - 0.5) * 2.5;
      const startZ = 4.95 + Math.random() * 0.55;
      mesh.position.set(startX, startY, startZ);
      this.apronGroup.add(mesh);

      this.funnelBalls.push({
        mesh,
        pos: new THREE.Vector3(startX, startY, startZ),
        vel: new THREE.Vector3(
          4.0 + Math.random() * 4.5,
          (Math.random() - 0.5) * 4.8,
          -2.5 - Math.random() * 2.5,
        ),
        quat: new THREE.Quaternion(),
        delay: i * 0.082,
        fallingInHole: false,
        age: 0,
      });
    }
  }

  public flushAllFunnelBalls(): void {
    for (const fb of this.funnelBalls) {
      this.apronGroup.remove(fb.mesh);
    }
    this.funnelBalls.length = 0;
  }

  public triggerStartButtonPress(): void {
    this.startPressAnim = 1.0;
  }

  public beginPayoutTicker(subtitle: string, tier: LaneTier): void {
    this.tickerCount = 0;
    this.tickerSubtitle = subtitle;
    this.tickerTier = tier;
    this.tickerVisibleTimer = 1.65;
    this.tickerPopAnim = 1.0;
    this.tickerSprite.visible = true;
    this.redrawPayoutTicker();
  }

  public spawnPayoutBallArc(
    tier: LaneTier = 'gold',
    incrementAmount: number = 1,
    visualBallCount: number = 1,
  ): void {
    const mat = this.currentMaterial === 'steel' ? this.steelMat : this.ceramicMat;
    const allowedVisuals = Math.max(
      0,
      Math.min(visualBallCount, MAX_ACTIVE_PAYOUT_ARCS - this.payoutBalls.length),
    );
    const targetIdx = Math.min(this.payoutPositions.length - 1, Math.max(0, this.displayedPayoutCount));
    const floorZ = (this.payoutPositions[targetIdx]?.z ?? -1.1) + 0.12;

    for (let i = 0; i < allowedVisuals; i++) {
      const mesh = new THREE.Mesh(this.ballGeo, mat);
      mesh.castShadow = true;

      const startPos = this.payoutSpoutExit
        .clone()
        .add(new THREE.Vector3((Math.random() - 0.5) * 4.6, 0.0, (Math.random() - 0.5) * 0.28));

      mesh.position.copy(startPos);
      this.apronGroup.add(mesh);

      this.payoutBalls.push({
        mesh,
        pos: startPos,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 14.0,
          -11.5 - Math.random() * 10.0,
          1.5 + Math.random() * 2.8,
        ),
        floorZ,
        bounces: 0,
        age: 0,
        tier,
      });
    }

    if (incrementAmount > 0) {
      this.tickerCount += incrementAmount;
      this.tickerVisibleTimer = 1.45;
      this.tickerPopAnim = 1.0;
      this.tickerSprite.visible = true;
      this.redrawPayoutTicker();
    }
    this.payoutLightFlash = 1.0;
  }

  public triggerCollectArcToBasket(count: number): void {
    const visualCount = Math.min(10, Math.max(3, Math.ceil(count / 2)));
    const mat = this.currentMaterial === 'steel' ? this.steelMat : this.ceramicMat;

    for (let i = 0; i < visualCount; i++) {
      const mesh = new THREE.Mesh(this.ballGeo, mat);
      mesh.castShadow = true;
      const startPos = this.payoutTrayCenter
        .clone()
        .add(new THREE.Vector3((Math.random() - 0.5) * 6.0, (Math.random() - 0.5) * 2.2, 0.6));
      const endPos = this.basketCenter
        .clone()
        .add(new THREE.Vector3((Math.random() - 0.5) * 5.0, (Math.random() - 0.5) * 2.2, 0.9));
      const ctrlPos = startPos
        .clone()
        .lerp(endPos, 0.5)
        .add(new THREE.Vector3(-1.2, 1.8, 9.2 + Math.random() * 1.8));

      mesh.position.copy(startPos);
      this.apronGroup.add(mesh);

      this.collectArcBalls.push({
        mesh,
        progress: -i * 0.06,
        duration: 0.42,
        startPos,
        ctrlPos,
        endPos,
      });
    }
  }

  public setBasketBallCount(count: number): void {
    // Strictly 1:1 physical steel ball count (never artificially inflated!)
    const visual = Math.min(this.basketPositions.length, Math.max(0, Math.floor(count)));
    if (visual === this.displayedBasketCount) return;
    const grew = visual > this.displayedBasketCount;
    this.displayedBasketCount = visual;
    this.basketInstancedBalls.count = visual;
    if (grew) {
      for (let i = 0; i < visual; i++) {
        this.basketRippleAmp[i] = Math.max(this.basketRippleAmp[i], 0.45);
      }
    }
    this.rebuildBasketInstances(0);
  }

  public setPayoutTrayBallCount(count: number): void {
    this.payoutTrayLogicalCount = Math.max(0, Math.floor(count));
    this.syncPayoutTrayVisualCount();
  }

  private syncPayoutTrayVisualCount(): void {
    // Strictly 1:1 physical count: subtract balls currently mid-flight in the payout arc so
    // e.g. 1 bet × 2 win displays EXACTLY 2 physical steel balls (never 3!)
    const settledCount = Math.max(0, this.payoutTrayLogicalCount - this.payoutBalls.length);
    const visual = Math.min(this.payoutPositions.length, settledCount);
    if (visual === this.displayedPayoutCount) return;
    this.displayedPayoutCount = visual;
    this.payoutInstancedBalls.count = visual;
    this.rebuildPayoutInstances(0);
  }

  private spawnHolePlusOnePop(): void {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.plusOneTex,
        transparent: true,
        depthTest: false,
        toneMapped: false,
      }),
    );
    const startPos = new THREE.Vector3(
      BASIN_HOLE_X + (Math.random() - 0.5) * 0.5,
      this.basinCenterY + (Math.random() - 0.5) * 0.35,
      4.2,
    );
    sprite.position.copy(startPos);
    sprite.scale.set(2.5, 1.5, 1);
    this.apronGroup.add(sprite);
    this.holePops.push({ sprite, age: 0, life: 0.48, startPos });
  }

  private spawnSparksAt(pos: THREE.Vector3, palette: number[], countTarget: number): void {
    let spawned = 0;
    for (const s of this.sparkPool) {
      if (s.active) continue;
      s.active = true;
      s.pos.copy(pos).add(new THREE.Vector3(0, 0, 0.35));
      const ang = Math.random() * Math.PI * 2;
      const spd = 6 + Math.random() * 13;
      s.vel.set(Math.cos(ang) * spd, Math.sin(ang) * spd, 8 + Math.random() * 11);
      s.age = 0;
      s.life = 0.18 + Math.random() * 0.12;
      s.size = 0.55 + Math.random() * 0.65;
      s.color.setHex(palette[spawned % palette.length]);
      spawned += 1;
      if (spawned >= countTarget) break;
    }
  }

  private triggerPayoutPileRipple(impactPos: THREE.Vector3): void {
    for (let i = 0; i < this.displayedPayoutCount; i++) {
      const p = this.payoutPositions[i];
      const dist = Math.hypot(p.x - impactPos.x, p.y - impactPos.y);
      if (dist < 4.8) {
        const amp = (1 - dist / 4.8) * 0.95;
        this.payoutRippleAmp[i] = Math.min(1, Math.max(this.payoutRippleAmp[i], amp));
      }
    }
  }

  private rebuildBasketInstances(timeSec: number): void {
    for (let i = 0; i < this.displayedBasketCount; i++) {
      const base = this.basketPositions[i];
      const rip = this.basketRippleAmp[i];
      if (rip > 0.002) {
        const bounceZ = Math.abs(Math.sin(timeSec * 38 + i * 1.3)) * rip * 0.32;
        TEMP_POS.set(base.x, base.y, base.z + bounceZ);
      } else {
        TEMP_POS.copy(base);
      }
      TEMP_MAT4.compose(TEMP_POS, IDENTITY_Q, ONE_SCALE);
      this.basketInstancedBalls.setMatrixAt(i, TEMP_MAT4);
    }
    this.basketInstancedBalls.instanceMatrix.needsUpdate = true;
  }

  private rebuildPayoutInstances(timeSec: number): void {
    for (let i = 0; i < this.displayedPayoutCount; i++) {
      const base = this.payoutPositions[i];
      const rip = this.payoutRippleAmp[i];
      if (rip > 0.002) {
        const bounceZ = Math.abs(Math.sin(timeSec * 42 + i * 1.5)) * rip * 0.44;
        const jx = Math.sin(timeSec * 36 + i * 2.1) * rip * 0.14;
        TEMP_POS.set(base.x + jx, base.y, base.z + bounceZ);
      } else {
        TEMP_POS.copy(base);
      }
      TEMP_MAT4.compose(TEMP_POS, IDENTITY_Q, ONE_SCALE);
      this.payoutInstancedBalls.setMatrixAt(i, TEMP_MAT4);
    }
    this.payoutInstancedBalls.instanceMatrix.needsUpdate = true;
  }

  /**
   * 4-substep real 3D sloped rectangular basin physics:
   * Gravity + V-sloped ramp acceleration + metallic wall rebound + ball-vs-ball collisions + sensor hole drop!
   */
  private stepFunnelBasinPhysics(dt: number): void {
    if (this.funnelBalls.length === 0) return;

    const r = MACHINE_CONFIG.ballRadius * 0.96;
    const minX = BASIN_X0 + r + 0.08;
    const maxX = BASIN_X1 - r - 0.08;
    const minY = this.basinY0 + r + 0.08;
    const maxY = this.basinY1 - r - 0.08;
    const substeps = 4;
    const subDt = dt / substeps;

    // Activate staggered toss delays first
    for (const fb of this.funnelBalls) {
      if (fb.delay > 0) {
        fb.delay -= dt;
        fb.mesh.visible = false;
      } else {
        fb.mesh.visible = true;
      }
    }

    for (let step = 0; step < substeps; step++) {
      // 1. Individual gravity, sloped surface & hole drop
      for (const fb of this.funnelBalls) {
        if (fb.delay > 0) continue;
        fb.age += subDt;

        const dx = fb.pos.x - BASIN_HOLE_X;
        const dy = fb.pos.y - this.basinCenterY;
        const distToHole = Math.hypot(dx, dy);

        if (fb.fallingInHole || distToHole < BASIN_HOLE_R * 0.84) {
          fb.fallingInHole = true;
          // Pull gently into hole center and drop straight down!
          fb.vel.x += (-dx * 36 - fb.vel.x * 4) * subDt;
          fb.vel.y += (-dy * 36 - fb.vel.y * 4) * subDt;
          fb.vel.z -= 120 * subDt;
          fb.pos.addScaledVector(fb.vel, subDt);
          continue;
        }

        fb.vel.z -= 98 * subDt;
        fb.pos.addScaledVector(fb.vel, subDt);

        // Rectangular rim rebounds
        if (fb.pos.x < minX) {
          fb.pos.x = minX;
          fb.vel.x = Math.abs(fb.vel.x) * 0.42;
        } else if (fb.pos.x > maxX) {
          fb.pos.x = maxX;
          fb.vel.x = -Math.abs(fb.vel.x) * 0.42;
        }
        if (fb.pos.y < minY) {
          fb.pos.y = minY;
          fb.vel.y = Math.abs(fb.vel.y) * 0.42;
        } else if (fb.pos.y > maxY) {
          fb.pos.y = maxY;
          fb.vel.y = -Math.abs(fb.vel.y) * 0.42;
        }

        // Sloped rectangular floor constraint + authentic down-slope gravitational acceleration!
        const floorZ = this.basinFloorZ(fb.pos.x, fb.pos.y) + r;
        if (fb.pos.z <= floorZ) {
          fb.pos.z = floorZ;
          if (fb.vel.z < -3.5) {
            fb.vel.z = -fb.vel.z * 0.36;
          } else {
            fb.vel.z = 0;
          }

          // Smooth signed slope gradient pulling EVERY ball inevitably down toward (BASIN_HOLE_X, basinCenterY)!
          const sx = Math.tanh(dx * 2.4);
          const sy = Math.tanh(dy * 2.4);
          fb.vel.x -= sx * 24.5 * subDt;
          fb.vel.y -= sy * 28.5 * subDt;

          // Subtle rolling friction so motion stays crisp and realistic
          const drag = Math.exp(-0.95 * subDt);
          fb.vel.x *= drag;
          fb.vel.y *= drag;
        }
      }

      // 2. Real 3D ball-vs-ball collisions inside the sloped basin (so +5 balls clack & jostle naturally!)
      const minDist = r * 2.02;
      for (let i = 0; i < this.funnelBalls.length; i++) {
        const a = this.funnelBalls[i];
        if (a.delay > 0 || a.fallingInHole) continue;
        for (let j = i + 1; j < this.funnelBalls.length; j++) {
          const b = this.funnelBalls[j];
          if (b.delay > 0 || b.fallingInHole) continue;
          const nx = b.pos.x - a.pos.x;
          const ny = b.pos.y - a.pos.y;
          const nz = b.pos.z - a.pos.z;
          const distSq = nx * nx + ny * ny + nz * nz;
          if (distSq > 1e-6 && distSq < minDist * minDist) {
            const dist = Math.sqrt(distSq);
            const inv = 1 / dist;
            const ux = nx * inv;
            const uy = ny * inv;
            const uz = nz * inv;
            const overlap = (minDist - dist) * 0.5;
            a.pos.x -= ux * overlap;
            a.pos.y -= uy * overlap;
            a.pos.z -= uz * overlap;
            b.pos.x += ux * overlap;
            b.pos.y += uy * overlap;
            b.pos.z += uz * overlap;

            const relVn = (b.vel.x - a.vel.x) * ux + (b.vel.y - a.vel.y) * uy + (b.vel.z - a.vel.z) * uz;
            if (relVn < 0) {
              const imp = -relVn * 0.72;
              a.vel.x -= ux * imp;
              a.vel.y -= uy * imp;
              a.vel.z -= uz * imp;
              b.vel.x += ux * imp;
              b.vel.y += uy * imp;
              b.vel.z += uz * imp;
            }
          }
        }
      }
    }

    // 3. Sync meshes, rolling spin & trigger "+1" right when a ball drops through the bottom sensor hole!
    for (let i = this.funnelBalls.length - 1; i >= 0; i--) {
      const fb = this.funnelBalls[i];
      if (fb.delay > 0) continue;

      // Physically accurate rolling rotation from horizontal displacement
      const speedXY = Math.hypot(fb.vel.x, fb.vel.y);
      if (speedXY > 0.2) {
        TEMP_AXIS.set(-fb.vel.y / speedXY, fb.vel.x / speedXY, 0);
        TEMP_DQ.setFromAxisAngle(TEMP_AXIS, (speedXY * dt) / r);
        fb.quat.premultiply(TEMP_DQ);
      }

      fb.mesh.position.copy(fb.pos);
      fb.mesh.quaternion.copy(fb.quat);

      if ((fb.fallingInHole && fb.pos.z < 1.88) || fb.age > 3.2) {
        this.apronGroup.remove(fb.mesh);
        this.funnelBalls.splice(i, 1);

        // Optical drop sensor triggered! Flash throat LED, pop "+1", emit sparks & increment bet!
        this.feederIntakeFlash = 1.0;
        this.spawnHolePlusOnePop();
        this.spawnSparksAt(
          new THREE.Vector3(BASIN_HOLE_X, this.basinCenterY, 2.75),
          [0x66e3ff, 0xfff3bf, 0xffd43b],
          4,
        );
        this.onFunnelBallEntered?.();
      }
    }
  }

  public update(dt: number, timeSec: number): void {
    // 1. Update backlit "+1 放珠" & "+5 连投" tactile buttons
    if (this.feed1PressAnim > 0.001) {
      this.feed1PressAnim = Math.max(0, this.feed1PressAnim - dt * 7.5);
    }
    this.feed1CapGroup.position.z = this.deckBtnBaseZ - Math.sin(this.feed1PressAnim * Math.PI) * 0.26;

    if (this.feed5PressAnim > 0.001) {
      this.feed5PressAnim = Math.max(0, this.feed5PressAnim - dt * 7.0);
    }
    this.feed5CapGroup.position.z = this.deckBtnBaseZ - Math.sin(this.feed5PressAnim * Math.PI) * 0.26;

    const canFeed = this.currentPhase !== 'SESSION_OVER';
    const feedPulse = canFeed ? 0.78 + 0.22 * Math.sin(timeSec * 4.2) : 0.25;
    this.feed1CapMat.emissiveIntensity = 0.12 * feedPulse;
    this.feed5CapMat.emissiveIntensity = 0.18 * feedPulse;

    if (this.feederIntakeFlash > 0.001) {
      this.feederIntakeFlash = Math.max(0, this.feederIntakeFlash - dt * 4.2);
    }

    // 2. Update glowing "开始 / PLAY" hero button (matte backlit, zero blown-out specular!)
    if (this.startPressAnim > 0.001) {
      this.startPressAnim = Math.max(0, this.startPressAnim - dt * 6.0);
    }
    this.startCapGroup.position.z = this.startBaseZ - Math.sin(this.startPressAnim * Math.PI) * 0.36;

    const readyToStart =
      canFeed &&
      (this.currentPhase === 'IDLE' || this.currentPhase === 'ROUND_MISS') &&
      this.stagedBetBalls + this.inFunnelCount >= MACHINE_CONFIG.minBet;
    if (readyToStart) {
      // Eye-catching marquee color-wave glow when >= 5 balls are staged and START is ready!
      const wave = 0.5 + 0.5 * Math.sin(timeSec * 8.5);
      const hue = 0.06 + 0.08 * Math.sin(timeSec * 4.2); // warm orange <-> golden yellow marquee pulse
      this.startCapMat.color.setHex(0xfff0c2);
      this.startCapMat.emissive.setHSL(hue, 0.96, 0.52);
      this.startCapMat.emissiveIntensity = 0.42 + wave * 0.52;
    } else {
      // Clearly greyed-out disabled state when fewer than 5 balls are staged (or round already active)
      this.startCapMat.color.setHex(0x6b707a);
      this.startCapMat.emissive.setHex(0x14161a);
      this.startCapMat.emissiveIntensity = 0.03;
    }

    // 3. Step real 3D sloped rectangular feeder basin physics!
    this.stepFunnelBasinPhysics(dt);

    // 3b. Animate mini floating "+1" sensor hole pops
    for (let i = this.holePops.length - 1; i >= 0; i--) {
      const p = this.holePops[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.apronGroup.remove(p.sprite);
        p.sprite.material.dispose();
        this.holePops.splice(i, 1);
        continue;
      }
      const u = p.age / p.life;
      p.sprite.position.set(p.startPos.x, p.startPos.y, p.startPos.z + u * 2.8);
      p.sprite.material.opacity = u < 0.2 ? u / 0.2 : 1 - (u - 0.2) / 0.8;
      const sc = 1 + Math.sin(Math.min(1, u * 3) * Math.PI) * 0.22;
      p.sprite.scale.set(2.5 * sc, 1.5 * sc, 1);
    }

    // 4. Simulate gravity + multi-bounce payout steel balls cascading from LowerSpoutMouth into lower Payout Basin!
    const trayMinX = TRAY_CX - 7.5;
    const trayMaxX = TRAY_CX + 7.5;
    const trayMinY = TRAY_CY - 2.6;
    const trayMaxY = TRAY_CY + 2.6;

    for (let i = this.payoutBalls.length - 1; i >= 0; i--) {
      const pb = this.payoutBalls[i];
      pb.age += dt;
      pb.vel.z -= 86.0 * dt;
      pb.pos.addScaledVector(pb.vel, dt);

      if (pb.pos.x < trayMinX) {
        pb.pos.x = trayMinX;
        pb.vel.x = Math.abs(pb.vel.x) * 0.55;
      } else if (pb.pos.x > trayMaxX) {
        pb.pos.x = trayMaxX;
        pb.vel.x = -Math.abs(pb.vel.x) * 0.55;
      }
      if (pb.pos.y < trayMinY) {
        pb.pos.y = trayMinY;
        pb.vel.y = Math.abs(pb.vel.y) * 0.46;
      } else if (pb.pos.y > trayMaxY) {
        pb.pos.y = trayMaxY;
        pb.vel.y = -Math.abs(pb.vel.y) * 0.46;
      }

      if (pb.pos.z <= pb.floorZ && pb.vel.z < 0) {
        pb.pos.z = pb.floorZ;
        pb.bounces += 1;
        if (pb.bounces === 1) {
          pb.vel.z = -pb.vel.z * 0.48;
          pb.vel.x *= 0.64;
          pb.vel.y *= 0.64;
          const pal =
            pb.tier === 'rainbow'
              ? [0xff87c3, 0xffe066, 0x66d9e8]
              : [0xfff3bf, 0xffd43b, 0xffa94d];
          this.spawnSparksAt(pb.pos, pal, 5);
          this.triggerPayoutPileRipple(pb.pos);
          this.payoutLightFlash = 1.0;
        } else {
          this.apronGroup.remove(pb.mesh);
          this.payoutBalls.splice(i, 1);
          this.syncPayoutTrayVisualCount();
          continue;
        }
      }

      if (pb.age > 0.95) {
        this.apronGroup.remove(pb.mesh);
        this.payoutBalls.splice(i, 1);
        this.syncPayoutTrayVisualCount();
        continue;
      }
      pb.mesh.position.copy(pb.pos);
    }

    // 5. Animate scooped reward balls arcing from lower Payout Basin into left Stock Basket
    for (let i = this.collectArcBalls.length - 1; i >= 0; i--) {
      const cb = this.collectArcBalls[i];
      cb.progress += dt / cb.duration;
      if (cb.progress < 0) {
        cb.mesh.visible = false;
        continue;
      }
      cb.mesh.visible = true;
      if (cb.progress >= 1) {
        this.apronGroup.remove(cb.mesh);
        this.collectArcBalls.splice(i, 1);
        continue;
      }
      const t = cb.progress;
      const inv = 1 - t;
      cb.mesh.position.set(
        inv * inv * cb.startPos.x + 2 * inv * t * cb.ctrlPos.x + t * t * cb.endPos.x,
        inv * inv * cb.startPos.y + 2 * inv * t * cb.ctrlPos.y + t * t * cb.endPos.y,
        inv * inv * cb.startPos.z + 2 * inv * t * cb.ctrlPos.z + t * t * cb.endPos.z,
      );
    }

    // 6. Decay pile ripples for both Left Basket & Lower Payout Basin
    let basketRippleDirty = false;
    for (let i = 0; i < this.displayedBasketCount; i++) {
      if (this.basketRippleAmp[i] > 0.002) {
        this.basketRippleAmp[i] = Math.max(0, this.basketRippleAmp[i] - dt * 5.0);
        basketRippleDirty = true;
      }
    }
    if (basketRippleDirty) this.rebuildBasketInstances(timeSec);

    let payoutRippleDirty = false;
    for (let i = 0; i < this.displayedPayoutCount; i++) {
      if (this.payoutRippleAmp[i] > 0.002) {
        this.payoutRippleAmp[i] = Math.max(0, this.payoutRippleAmp[i] - dt * 5.4);
        payoutRippleDirty = true;
      }
    }
    if (payoutRippleDirty) this.rebuildPayoutInstances(timeSec);

    // 7. Update metallic sparks (strictly using SPARK_SCALE, NEVER mutating ONE_SCALE!)
    let sparkDirty = false;
    for (let i = 0; i < this.sparkPool.length; i++) {
      const s = this.sparkPool[i];
      if (!s.active) continue;
      sparkDirty = true;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        TEMP_MAT4.makeScale(0, 0, 0);
        this.sparkMesh.setMatrixAt(i, TEMP_MAT4);
        continue;
      }
      s.vel.z -= 48 * dt;
      s.pos.addScaledVector(s.vel, dt);
      const t = 1 - s.age / s.life;
      SPARK_SCALE.setScalar(s.size * t);
      TEMP_MAT4.compose(s.pos, IDENTITY_Q, SPARK_SCALE);
      this.sparkMesh.setMatrixAt(i, TEMP_MAT4);
      this.sparkMesh.setColorAt(i, s.color);
    }
    if (sparkDirty) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    }

    // 8. Dynamic Payout Spout spotlight beam inside lower payout tray
    const isPaying = this.currentPhase === 'PAYOUT_WIN' || this.payoutBalls.length > 0;
    if (this.payoutLightFlash > 0.001) {
      this.payoutLightFlash = Math.max(0, this.payoutLightFlash - dt * 5.0);
    }
    if (isPaying) {
      if (this.tickerTier === 'rainbow') {
        this.payoutSpoutLight.color.setHSL((timeSec * 1.6) % 1, 0.9, 0.62);
      } else {
        this.payoutSpoutLight.color.setHex(0xffd066);
      }
      // Soft golden spotlight inside the catch tray without blowing out specular glare on the copper apron!
      this.payoutSpoutLight.intensity = 7.5 + this.payoutLightFlash * 8.5;
    } else if (this.payoutTrayLogicalCount > 0) {
      const pulse = 0.75 + 0.25 * Math.sin(timeSec * 4.2);
      this.payoutSpoutLight.color.setHex(0xffc857);
      this.payoutSpoutLight.intensity = 4.5 * pulse;
    } else {
      this.payoutSpoutLight.color.setHex(0xffb84d);
      this.payoutSpoutLight.intensity = 2.0;
    }

    // 9. Elastic live floating payout counter centered cleanly above the lower payout catch tray (zero overlap with START/OLED!)
    if (this.tickerVisibleTimer > 0) {
      this.tickerVisibleTimer = Math.max(0, this.tickerVisibleTimer - dt);
      if (this.tickerPopAnim > 0) {
        this.tickerPopAnim = Math.max(0, this.tickerPopAnim - dt * 7.5);
      }
      const popScale = 1.0 + Math.sin(this.tickerPopAnim * Math.PI) * 0.16;
      const fade = this.tickerVisibleTimer < 0.35 ? this.tickerVisibleTimer / 0.35 : 1.0;
      const floatZ = 2.1 + (1 - fade) * 1.2;
      this.tickerSprite.position.set(TRAY_CX, TRAY_CY - 0.6, floatZ);
      this.tickerSprite.scale.set(8.4 * popScale, 3.1 * popScale, 1);
      this.tickerSprite.material.opacity = fade;
      this.tickerSprite.visible = !this.inLobbyMode && this.tickerVisibleTimer > 0.01;
    }

    // 10. Floating "Click to scoop reward balls" pill when payout finished & balls wait in lower tray (hidden in Lobby!)
    const showCollectPrompt =
      !this.inLobbyMode &&
      this.payoutTrayLogicalCount > 0 &&
      !isPaying &&
      this.tickerVisibleTimer <= 0.15;
    this.collectPromptSprite.visible = showCollectPrompt;
    if (showCollectPrompt) {
      if (this.lastCollectPromptCount !== this.payoutTrayLogicalCount) {
        this.lastCollectPromptCount = this.payoutTrayLogicalCount;
        this.redrawCollectPrompt(this.payoutTrayLogicalCount);
      }
      const bob = Math.sin(timeSec * 4.5) * 0.28;
      this.collectPromptSprite.position.set(TRAY_CX, TRAY_CY - 0.2, 2.1 + bob);
    }
  }
}
