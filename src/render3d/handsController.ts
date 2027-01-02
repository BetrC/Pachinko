import * as THREE from 'three';
import type { BoardLayout } from '../config/boardLayout';
import { MACHINE_CONFIG, type BallMaterialKind } from '../config/machineConfig';
import type { LoadedPachinkoAssets } from './assetLoader';

interface HandRig {
  root: THREE.Group;
  inner: THREE.Group;
  thumbPivot: THREE.Object3D;
  indexPivot: THREE.Object3D;
  fingersPivot: THREE.Object3D;
  curPos: THREE.Vector3;
  curRot: THREE.Euler;
}

type LeftAction =
  | { kind: 'idle' }
  | { kind: 'feed'; t: number; duration: number; fastChain: boolean }
  | { kind: 'collect'; t: number; duration: number }
  | { kind: 'pickupCard'; t: number; duration: number };

type RightAction =
  | { kind: 'idle' }
  | { kind: 'pressStart'; t: number; duration: number };

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function quadBezier(
  out: THREE.Vector3,
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  t: number,
): THREE.Vector3 {
  const inv = 1 - t;
  return out.set(
    inv * inv * p0.x + 2 * inv * t * p1.x + t * t * p2.x,
    inv * inv * p0.y + 2 * inv * t * p1.y + t * t * p2.y,
    inv * inv * p0.z + 2 * inv * t * p1.z + t * t * p2.z,
  );
}

/**
 * Scheme-1 Procedural First-Person Stylized Hands Controller:
 * Drives articulated half-finger gloved Left & Right hands exported from Blender (`hands.glb`):
 * - Left Hand: picks gleaming steel balls from left amber basket -> drops into center Feeder Trough (supports rapid unlimited feeding!),
 *              and scoops reward steel balls out of the lower protruding Payout Basin -> pours into left Stock Basket!
 * - Right Hand: presses the glowing "开始 / PLAY" hero button, and dynamically grips & pulls the right chrome spring plunger!
 */
export class HandsController {
  public readonly group = new THREE.Group();

  private readonly left: HandRig;
  private readonly right: HandRig;
  private readonly heldBallMesh: THREE.Mesh;
  private readonly scoopClusterGroup = new THREE.Group();
  private readonly steelMat: THREE.MeshPhysicalMaterial;
  private readonly ceramicMat: THREE.MeshPhysicalMaterial;

  // Spatial anchors in V3 40cm board-space (aligned 1:1 with BasketAndTray & PlayfieldMesh!)
  private readonly desktopLeftIdlePos = new THREE.Vector3(-19.2, -48.6, 3.2);
  private readonly portraitLeftIdlePos = new THREE.Vector3(-17.8, -48.0, 3.2);
  private readonly leftIdlePos = new THREE.Vector3(-19.2, -48.6, 3.2);
  private readonly leftBasketPickPos = new THREE.Vector3(-15.0, -35.8, 4.1);
  private readonly leftFeederDropPos = new THREE.Vector3(-6.8, -35.2, 5.9);
  private readonly leftTrayScoopPos = new THREE.Vector3(-0.6, -44.8, 1.45);
  private readonly leftBasketPourPos = new THREE.Vector3(-14.8, -35.8, 6.2);
  private readonly leftCardGrabPos = new THREE.Vector3(-4.2, -16.0, 12.8);

  private readonly desktopRightIdlePos = new THREE.Vector3(20.4, -49.8, 2.8);
  private readonly portraitRightIdlePos = new THREE.Vector3(19.2, -49.2, 2.8);
  private readonly rightIdlePos = new THREE.Vector3(20.4, -49.8, 2.8);
  private readonly rightStartHoverPos = new THREE.Vector3(15.65, -36.4, 6.2);
  private readonly rightStartPressPos = new THREE.Vector3(15.65, -36.4, 5.0);
  private readonly plungerRestKnobPos: THREE.Vector3;

  private leftAction: LeftAction = { kind: 'idle' };
  private rightAction: RightAction = { kind: 'idle' };

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpCtrl = new THREE.Vector3();
  private readonly tmpTargetPos = new THREE.Vector3();
  private readonly tmpTargetRot = new THREE.Euler();

  constructor(layout: BoardLayout, assets: LoadedPachinkoAssets) {
    this.plungerRestKnobPos = new THREE.Vector3(
      layout.launchLaneCenterX + 2.55,
      layout.plungerRestY - 21.4,
      2.85,
    );

    const handsScene = assets.hands.scene.clone(true);
    const leftNode = handsScene.getObjectByName('LeftHandRoot');
    const rightNode = handsScene.getObjectByName('RightHandRoot');
    if (!leftNode || !rightNode) {
      throw new Error('hands.glb is missing LeftHandRoot or RightHandRoot');
    }

    const tuneShadows = (obj: THREE.Object3D) => {
      obj.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          const m = child.material as THREE.MeshStandardMaterial;
          if (m) {
            // Keep rich matte leather & natural warm skin (zero plastic shine!)
            m.envMapIntensity = m.name === 'GloveChromeClasp' ? 1.8 : 0.38;
          }
        }
      });
    };

    this.left = this.mountHand(leftNode, 'LeftHandRoot', this.leftIdlePos);
    this.right = this.mountHand(rightNode, 'RightHandRoot', this.rightIdlePos);
    tuneShadows(this.left.root);
    tuneShadows(this.right.root);

    // Held gleaming steel ball pinched between Left thumb & index tip during feeding!
    const ballGeo = new THREE.SphereGeometry(MACHINE_CONFIG.ballRadius * 1.02, 24, 18);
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

    // Note: inside `left.inner` which is rotated +PI/2 around X, glTF Y-up maps (x, y_board, z_board) -> (x, z_board, -y_board)
    // Attach directly to `left.root` (already in native board-space!) for crystal-clear coordinates:
    this.heldBallMesh = new THREE.Mesh(ballGeo, this.steelMat);
    this.heldBallMesh.position.set(1.58, 3.35, -0.95);
    this.heldBallMesh.castShadow = true;
    this.heldBallMesh.visible = false;
    this.left.root.add(this.heldBallMesh);

    // Cluster of 5 gleaming scooped steel balls nestled in palm during reward collection!
    const offsets: Array<[number, number, number]> = [
      [0.0, 1.4, -1.2],
      [-0.85, 1.9, -1.1],
      [0.85, 1.85, -1.1],
      [-0.4, 0.85, -1.25],
      [0.5, 0.9, -1.25],
    ];
    for (const [ox, oy, oz] of offsets) {
      const m = new THREE.Mesh(ballGeo, this.steelMat);
      m.position.set(ox, oy, oz);
      m.castShadow = true;
      this.scoopClusterGroup.add(m);
    }
    this.scoopClusterGroup.visible = false;
    this.left.root.add(this.scoopClusterGroup);
  }

  private mountHand(node: THREE.Object3D, prefix: string, idlePos: THREE.Vector3): HandRig {
    const root = new THREE.Group();
    root.position.copy(idlePos);

    const inner = new THREE.Group();
    inner.rotation.x = Math.PI / 2;
    inner.add(node);
    root.add(inner);
    this.group.add(root);

    const thumbPivot = node.getObjectByName(`${prefix}_ThumbPivot`);
    const indexPivot = node.getObjectByName(`${prefix}_IndexPivot`);
    const fingersPivot = node.getObjectByName(`${prefix}_FingersPivot`);
    if (!thumbPivot || !indexPivot || !fingersPivot) {
      throw new Error(`hands.glb is missing articulated finger pivots for ${prefix}`);
    }

    return {
      root,
      inner,
      thumbPivot,
      indexPivot,
      fingersPivot,
      curPos: idlePos.clone(),
      curRot: new THREE.Euler(),
    };
  }

  public setPortraitMode(isPortrait: boolean): void {
    this.leftIdlePos.copy(isPortrait ? this.portraitLeftIdlePos : this.desktopLeftIdlePos);
    this.rightIdlePos.copy(isPortrait ? this.portraitRightIdlePos : this.desktopRightIdlePos);
    if (this.leftAction.kind === 'idle') {
      this.left.curPos.copy(this.leftIdlePos);
      this.left.root.position.copy(this.leftIdlePos);
    }
    if (this.rightAction.kind === 'idle') {
      this.right.curPos.copy(this.rightIdlePos);
      this.right.root.position.copy(this.rightIdlePos);
    }
  }

  public setBallMaterial(kind: BallMaterialKind): void {
    const mat = kind === 'steel' ? this.steelMat : this.ceramicMat;
    this.heldBallMesh.material = mat;
    this.scoopClusterGroup.traverse((o) => {
      if (o instanceof THREE.Mesh) o.material = mat;
    });
  }

  public triggerFeedBall(): void {
    const fastChain = this.leftAction.kind === 'feed' && this.leftAction.t > 0.25;
    this.leftAction = {
      kind: 'feed',
      t: 0,
      duration: fastChain ? 0.28 : 0.44,
      fastChain,
    };
  }

  public triggerCollectPayout(): void {
    this.leftAction = {
      kind: 'collect',
      t: 0,
      duration: 0.72,
    };
  }

  public triggerPickupCard(): void {
    this.leftAction = {
      kind: 'pickupCard',
      t: 0,
      duration: 1.55,
    };
  }

  public triggerPressStart(): void {
    this.rightAction = {
      kind: 'pressStart',
      t: 0,
      duration: 0.34,
    };
  }

  public update(
    dt: number,
    timeSec: number,
    pullRatio: number,
    isPulling: boolean,
    isReadyToLaunch: boolean,
  ): void {
    this.updateLeftHand(dt, timeSec);
    this.updateRightHand(dt, timeSec, pullRatio, isPulling, isReadyToLaunch);
  }

  private updateLeftHand(dt: number, timeSec: number): void {
    let thumbAngle = 0;
    let indexAngle = 0;
    let fingersAngle = 0;
    this.heldBallMesh.visible = false;
    this.scoopClusterGroup.visible = false;

    if (this.leftAction.kind === 'feed') {
      this.leftAction.t += dt / this.leftAction.duration;
      const p = this.leftAction.t;
      if (p >= 1) {
        this.leftAction = { kind: 'idle' };
      } else if (p < 0.38) {
        // Phase 1: Reach into left amber basket & pinch steel ball
        const u = smoothstep(p / 0.38);
        const start = this.leftAction.fastChain ? this.leftFeederDropPos : this.leftIdlePos;
        this.tmpCtrl.copy(start).lerp(this.leftBasketPickPos, 0.5).add(new THREE.Vector3(0, 0, 3.2));
        quadBezier(this.tmpTargetPos, start, this.tmpCtrl, this.leftBasketPickPos, u);
        this.tmpTargetRot.set(-0.22, 0.16, -0.35);
        thumbAngle = u * 0.28;
        indexAngle = u * 0.32;
        fingersAngle = 0.55;
        this.heldBallMesh.visible = u > 0.78;
      } else if (p < 0.78) {
        // Phase 2: Carry gleaming steel ball in crisp arc to center Feeder Trough
        const u = smoothstep((p - 0.38) / 0.40);
        this.tmpCtrl
          .copy(this.leftBasketPickPos)
          .lerp(this.leftFeederDropPos, 0.5)
          .add(new THREE.Vector3(0, 1.5, 4.4));
        quadBezier(this.tmpTargetPos, this.leftBasketPickPos, this.tmpCtrl, this.leftFeederDropPos, u);
        this.tmpTargetRot.set(-0.18, 0.24, -0.46);
        thumbAngle = 0.28;
        indexAngle = 0.32;
        fingersAngle = 0.65;
        this.heldBallMesh.visible = u < 0.88;
      } else {
        // Phase 3: Open thumb/index fingers to drop ball & gently lift back
        const u = smoothstep((p - 0.78) / 0.22);
        this.tmpTargetPos.copy(this.leftFeederDropPos).add(new THREE.Vector3(-1.2 * u, -1.6 * u, 1.2 * u));
        this.tmpTargetRot.set(-0.12, 0.18, -0.42);
        thumbAngle = -0.18 * u;
        indexAngle = -0.22 * u;
        fingersAngle = 0.42;
      }
    } else if (this.leftAction.kind === 'collect') {
      this.leftAction.t += dt / this.leftAction.duration;
      const p = this.leftAction.t;
      if (p >= 1) {
        this.leftAction = { kind: 'idle' };
      } else if (p < 0.32) {
        // Phase 1: Reach into protruding lower Payout Tray and scoop!
        const u = smoothstep(p / 0.32);
        this.tmpCtrl.copy(this.leftIdlePos).lerp(this.leftTrayScoopPos, 0.5).add(new THREE.Vector3(0, 0, 3.0));
        quadBezier(this.tmpTargetPos, this.leftIdlePos, this.tmpCtrl, this.leftTrayScoopPos, u);
        this.tmpTargetRot.set(0.18, -0.22, -0.58);
        fingersAngle = 0.3 + u * 0.65;
        thumbAngle = u * 0.35;
        this.scoopClusterGroup.visible = u > 0.72;
      } else if (p < 0.74) {
        // Phase 2: Lift cupped handful of gleaming reward steel balls over to Left Basket
        const u = smoothstep((p - 0.32) / 0.42);
        this.tmpCtrl
          .copy(this.leftTrayScoopPos)
          .lerp(this.leftBasketPourPos, 0.5)
          .add(new THREE.Vector3(-2.5, 2.0, 6.2));
        quadBezier(this.tmpTargetPos, this.leftTrayScoopPos, this.tmpCtrl, this.leftBasketPourPos, u);
        this.tmpTargetRot.set(0.24 - u * 0.58, -0.22 + u * 0.75, -0.55 + u * 0.38);
        fingersAngle = 0.92;
        thumbAngle = 0.35;
        this.scoopClusterGroup.visible = u < 0.86;
      } else {
        // Phase 3: Tilt palm to pour balls into left amber basket and relax
        const u = smoothstep((p - 0.74) / 0.26);
        this.tmpTargetPos.copy(this.leftBasketPourPos).lerp(this.leftIdlePos, u);
        this.tmpTargetRot.set(-0.34 * (1 - u), 0.55 * (1 - u), -0.18);
        fingersAngle = 0.85 * (1 - u) + 0.25 * u;
      }
    } else if (this.leftAction.kind === 'pickupCard') {
      this.leftAction.t += dt / this.leftAction.duration;
      const p = this.leftAction.t;
      if (p >= 1) {
        this.leftAction = { kind: 'idle' };
      } else if (p < 0.45) {
        // Wait briefly while card slides out, then reach up to pinch the hovering 弹珠卡
        const u = smoothstep(Math.max(0, (p - 0.14) / 0.31));
        this.tmpCtrl.copy(this.leftIdlePos).lerp(this.leftCardGrabPos, 0.5).add(new THREE.Vector3(-3.0, 2.0, 4.5));
        quadBezier(this.tmpTargetPos, this.leftIdlePos, this.tmpCtrl, this.leftCardGrabPos, u);
        this.tmpTargetRot.set(-0.32, 0.22, -0.35);
        thumbAngle = 0.15 + u * 0.35;
        indexAngle = 0.12 + u * 0.45;
        fingersAngle = 0.35 + u * 0.45;
      } else if (p < 0.65) {
        // Hold pinched card briefly
        this.tmpTargetPos.copy(this.leftCardGrabPos);
        this.tmpTargetRot.set(-0.32, 0.22, -0.35);
        thumbAngle = 0.52;
        indexAngle = 0.58;
        fingersAngle = 0.82;
      } else {
        // Sweep card smoothly down to player's pocket!
        const u = smoothstep((p - 0.65) / 0.35);
        this.tmpTargetPos.copy(this.leftCardGrabPos).lerp(this.leftIdlePos, u);
        this.tmpTargetRot.set(-0.32 * (1 - u) - 0.18 * u, 0.22 * (1 - u) + 0.16 * u, -0.35 * (1 - u) - 0.26 * u);
        thumbAngle = 0.52 * (1 - u) + 0.22 * u;
        indexAngle = 0.58 * (1 - u) + 0.38 * u;
        fingersAngle = 0.82 * (1 - u) + 0.56 * u;
      }
    }

    if (this.leftAction.kind === 'idle') {
      const breath = Math.sin(timeSec * 1.8);
      this.tmpTargetPos.set(
        this.leftIdlePos.x,
        this.leftIdlePos.y + breath * 0.32,
        this.leftIdlePos.z + breath * 0.24,
      );
      this.tmpTargetRot.set(-0.18, 0.16, -0.26);
      fingersAngle = 0.56 + breath * 0.04;
      indexAngle = 0.38;
      thumbAngle = 0.22;
    }

    const follow = this.leftAction.kind === 'idle' ? 7.5 : 22.0;
    const alpha = 1 - Math.exp(-follow * dt);
    this.left.curPos.lerp(this.tmpTargetPos, alpha);
    this.left.curRot.x += (this.tmpTargetRot.x - this.left.curRot.x) * alpha;
    this.left.curRot.y += (this.tmpTargetRot.y - this.left.curRot.y) * alpha;
    this.left.curRot.z += (this.tmpTargetRot.z - this.left.curRot.z) * alpha;

    this.left.root.position.copy(this.left.curPos);
    this.left.root.rotation.copy(this.left.curRot);
    // In glTF Y-up local space inside left.inner, rotating around X curls fingers downward!
    this.left.thumbPivot.rotation.z = -thumbAngle;
    this.left.indexPivot.rotation.x = indexAngle;
    this.left.fingersPivot.rotation.x = fingersAngle;
  }

  private updateRightHand(
    dt: number,
    timeSec: number,
    pullRatio: number,
    isPulling: boolean,
    isReadyToLaunch: boolean,
  ): void {
    let thumbAngle = 0.12;
    let indexAngle = 0.25;
    let fingersAngle = 0.42;

    if (this.rightAction.kind === 'pressStart') {
      this.rightAction.t += dt / this.rightAction.duration;
      const p = this.rightAction.t;
      if (p >= 1) {
        this.rightAction = { kind: 'idle' };
      } else if (p < 0.45) {
        // Swoop over START button and press down crisply!
        const u = smoothstep(p / 0.45);
        this.tmpPos.copy(this.rightStartHoverPos).lerp(this.rightStartPressPos, Math.max(0, (u - 0.55) / 0.45));
        this.tmpTargetPos.copy(this.rightIdlePos).lerp(this.tmpPos, u);
        this.tmpTargetRot.set(-0.22, -0.18, 0.34);
        indexAngle = -0.18;
        fingersAngle = 0.72;
        thumbAngle = 0.25;
      } else {
        // Rebound off START button toward plunger standby
        const u = smoothstep((p - 0.45) / 0.55);
        this.tmpTargetPos.copy(this.rightStartPressPos).lerp(this.rightIdlePos, u);
        this.tmpTargetRot.set(-0.14, -0.14, 0.24);
        indexAngle = 0.18 * u;
        fingersAngle = 0.55;
      }
    }

    if (this.rightAction.kind === 'idle') {
      if (isPulling || isReadyToLaunch) {
        // Dynamically grip & track the knurled chrome spring plunger knob (rest right on plunger when ready!)
        const pullBackCm = pullRatio * 5.2;
        const gripTightness = isPulling ? 1.0 : 0.78;
        this.tmpTargetPos.set(
          this.plungerRestKnobPos.x + (1 - gripTightness) * 0.9,
          this.plungerRestKnobPos.y - pullBackCm - (1 - gripTightness) * 1.0,
          this.plungerRestKnobPos.z + (1 - gripTightness) * 0.45,
        );
        this.tmpTargetRot.set(0.14, -0.34, 0.44 + pullRatio * 0.08);
        thumbAngle = 0.34 * gripTightness + 0.12;
        indexAngle = 0.78 * gripTightness + 0.22;
        fingersAngle = 0.92 * gripTightness + 0.32;
      } else {
        const breath = Math.sin(timeSec * 1.8 + 0.8);
        this.tmpTargetPos.set(
          this.rightIdlePos.x,
          this.rightIdlePos.y + breath * 0.32,
          this.rightIdlePos.z + breath * 0.22,
        );
        this.tmpTargetRot.set(0.06, -0.24, 0.34);
        fingersAngle = 0.58 + breath * 0.04;
        indexAngle = 0.40;
        thumbAngle = 0.22;
      }
    }

    const follow = isPulling ? 28.0 : this.rightAction.kind === 'pressStart' ? 22.0 : 9.0;
    const alpha = 1 - Math.exp(-follow * dt);
    this.right.curPos.lerp(this.tmpTargetPos, alpha);
    this.right.curRot.x += (this.tmpTargetRot.x - this.right.curRot.x) * alpha;
    this.right.curRot.y += (this.tmpTargetRot.y - this.right.curRot.y) * alpha;
    this.right.curRot.z += (this.tmpTargetRot.z - this.right.curRot.z) * alpha;

    this.right.root.position.copy(this.right.curPos);
    this.right.root.rotation.copy(this.right.curRot);
    this.right.thumbPivot.rotation.z = thumbAngle;
    this.right.indexPivot.rotation.x = indexAngle;
    this.right.fingersPivot.rotation.x = fingersAngle;
  }
}
