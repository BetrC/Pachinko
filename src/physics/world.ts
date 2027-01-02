import RAPIER from '@dimforge/rapier2d-compat';
import { BOARD_LAYOUT, type BoardLayout } from '../config/boardLayout';
import {
  BALL_MATERIALS,
  MACHINE_CONFIG,
  type BallMaterialKind,
} from '../config/machineConfig';
import { createRng, type Rng } from '../core/rng';
import { computePlungerShot } from './plunger';

const GROUP_BOARD = 0x0001;
const GROUP_PLAYFIELD_BALL = 0x0002;
const GROUP_LAUNCH_BALL = 0x0004;
const GROUP_ONEWAY_GATE = 0x0008;

function makeGroups(membership: number, filter: number): number {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

const GROUPS_BOARD = makeGroups(GROUP_BOARD, GROUP_PLAYFIELD_BALL | GROUP_LAUNCH_BALL);
const GROUPS_LAUNCH_BALL = makeGroups(
  GROUP_LAUNCH_BALL,
  GROUP_BOARD | GROUP_PLAYFIELD_BALL | GROUP_LAUNCH_BALL,
);
const GROUPS_PLAYFIELD_BALL = makeGroups(
  GROUP_PLAYFIELD_BALL,
  GROUP_BOARD | GROUP_PLAYFIELD_BALL | GROUP_LAUNCH_BALL | GROUP_ONEWAY_GATE,
);
const GROUPS_ONEWAY_GATE = makeGroups(GROUP_ONEWAY_GATE, GROUP_PLAYFIELD_BALL);

export interface PhysicsImpactEvent {
  kind: 'pin' | 'divider' | 'wall' | 'ball';
  x: number;
  y: number;
  speed: number;
  pinId?: number;
}

export interface PhysicsStepEvents {
  impacts: PhysicsImpactEvent[];
  landedSlots: Array<{ ballId: number; slotIndex: number; x: number; y: number }>;
  weakReturns: number[];
  exitedLaunchLane: number[];
}

export interface LiveBallState {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  inLaunchLane: boolean;
  settled: boolean;
  settledSlot: number;
}

interface InternalBall {
  id: number;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  inLaunchLane: boolean;
  launched: boolean;
  ageSinceLaunch: number;
  stuckTimer: number;
  settled: boolean;
  settledSlot: number;
  settledTimer: number;
}

interface ColliderMeta {
  kind: 'pin' | 'divider' | 'wall' | 'ball';
  pinId?: number;
  x?: number;
  y?: number;
}

let rapierInitPromise: Promise<void> | null = null;

export function initPhysicsRuntime(): Promise<void> {
  if (!rapierInitPromise) {
    const g = globalThis as unknown as {
      WXWebAssembly?: {
        instantiate: (
          path: string,
          imports?: WebAssembly.Imports,
        ) => Promise<WebAssembly.WebAssemblyInstantiatedSource>;
      };
      wx?: {
        loadSubpackage?: (opts: {
          name: string;
          success?: () => void;
          fail?: (err: unknown) => void;
        }) => void;
      };
      WebAssembly?: typeof WebAssembly;
    };

    if (g.WXWebAssembly && g.wx) {
      rapierInitPromise = new Promise<void>((resolve, reject) => {
        const initViaWxWasm = () => {
          const wasmPath = 'subpackages/physics/rapier_wasm2d_bg.wasm.br';
          const prevWA = g.WebAssembly;
          const wxWasmAny = g.WXWebAssembly as unknown as Record<string, unknown>;
          g.WebAssembly = {
            ...(prevWA ?? {}),
            Instance: wxWasmAny.Instance ?? class WxWasmInstance {},
            Module: wxWasmAny.Module ?? class WxWasmModule {},
            Memory: wxWasmAny.Memory ?? class WxWasmMemory {},
            Table: wxWasmAny.Table ?? class WxWasmTable {},
            instantiate: (_moduleOrBytes: unknown, imports?: WebAssembly.Imports) =>
              g.WXWebAssembly!.instantiate(wasmPath, imports),
            instantiateStreaming: undefined,
          } as unknown as typeof WebAssembly;

          Promise.resolve(
            (RAPIER.init as unknown as (input?: unknown) => Promise<void>)(new Uint8Array([0])),
          ).then(
            () => resolve(),
            (err) => reject(err),
          );
        };

        if (typeof g.wx?.loadSubpackage === 'function') {
          g.wx.loadSubpackage({
            name: 'physics',
            success: initViaWxWasm,
            fail: reject,
          });
        } else {
          initViaWxWasm();
        }
      });
    } else {
      rapierInitPromise = RAPIER.init();
    }
  }
  return rapierInitPromise;
}

export class PachinkoPhysicsWorld {
  public readonly layout: BoardLayout;
  private readonly world: RAPIER.World;
  private readonly eventQueue: RAPIER.EventQueue;
  private readonly rng: Rng;
  private readonly colliderMeta = new Map<number, ColliderMeta>();
  private readonly balls = new Map<number, InternalBall>();
  private readonly ballByCollider = new Map<number, InternalBall>();

  private nextBallId = 1;
  private materialKind: BallMaterialKind = 'steel';
  private tiltDeg: number = MACHINE_CONFIG.defaultTiltDeg;
  private accumulator = 0;

  constructor(layout: BoardLayout = BOARD_LAYOUT, rng: Rng = createRng()) {
    this.layout = layout;
    this.rng = rng;

    const gravityY = this.computeGravityY(this.tiltDeg);
    this.world = new RAPIER.World({ x: 0, y: gravityY });
    this.world.timestep = 1 / MACHINE_CONFIG.physicsHz;
    this.eventQueue = new RAPIER.EventQueue(true);

    this.buildStaticBoard();
  }

  private computeGravityY(tiltDeg: number): number {
    const rad = (tiltDeg * Math.PI) / 180;
    return -MACHINE_CONFIG.gravityCmPerSec2 * Math.sin(rad);
  }

  public setTiltDeg(tiltDeg: number): void {
    this.tiltDeg = Math.max(MACHINE_CONFIG.minTiltDeg, Math.min(MACHINE_CONFIG.maxTiltDeg, tiltDeg));
    this.world.gravity = { x: 0, y: this.computeGravityY(this.tiltDeg) };
  }

  public setMaterial(kind: BallMaterialKind): void {
    this.materialKind = kind;
    const spec = BALL_MATERIALS[kind];
    for (const ball of this.balls.values()) {
      ball.collider.setRestitution(spec.restitution);
      ball.collider.setFriction(spec.friction);
      ball.body.setLinearDamping(spec.linearDamping);
    }
  }

  private buildStaticBoard(): void {
    const boardBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());

    // 1. Outer perimeter walls & smooth elliptical top arch
    const outer = this.layout.outerBoundary;
    for (let i = 0; i < outer.length - 1; i++) {
      const a = outer[i];
      const b = outer[i + 1];
      const col = this.world.createCollider(
        RAPIER.ColliderDesc.segment(a, b)
          .setRestitution(0.32)
          .setFriction(0.03)
          .setCollisionGroups(GROUPS_BOARD),
        boardBody,
      );
      this.colliderMeta.set(col.handle, { kind: 'wall', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    }

    // 2. Inner launch lane divider wall (right lane separator)
    const inner = this.layout.innerLaneWall;
    for (let i = 0; i < inner.length - 1; i++) {
      const a = inner[i];
      const b = inner[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-4) continue;
      const angle = Math.atan2(dy, dx) - Math.PI / 2;
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const col = this.world.createCollider(
        RAPIER.ColliderDesc.capsule(len / 2, 0.25)
          .setTranslation(midX, midY)
          .setRotation(angle)
          .setRestitution(0.32)
          .setFriction(0.02)
          .setCollisionGroups(GROUPS_BOARD),
        boardBody,
      );
      this.colliderMeta.set(col.handle, { kind: 'wall', x: midX, y: midY });
    }

    // 3. Plunger rest floor in launch lane so ready balls sit neatly on top of plunger head
    const plungerFloor = this.world.createCollider(
      RAPIER.ColliderDesc.segment(
        { x: this.layout.laneDividerX + 0.25, y: this.layout.plungerRestY },
        { x: this.layout.rightOuterWallX, y: this.layout.plungerRestY },
      )
        .setRestitution(0.2)
        .setFriction(0.05)
        .setCollisionGroups(GROUPS_BOARD),
      boardBody,
    );
    this.colliderMeta.set(plungerFloor.handle, { kind: 'wall' });

    // 4. One-way gate across top exit of launch lane (blocks playfield balls from falling back into lane)
    const gate = this.layout.exitGateSegment;
    const gateCol = this.world.createCollider(
      RAPIER.ColliderDesc.segment(gate.a, gate.b)
        .setRestitution(0.35)
        .setFriction(0.02)
        .setCollisionGroups(GROUPS_ONEWAY_GATE),
      boardBody,
    );
    this.colliderMeta.set(gateCol.handle, { kind: 'wall' });

    // 5. Dense vertical steel nails
    for (const pin of this.layout.pins) {
      const col = this.world.createCollider(
        RAPIER.ColliderDesc.ball(pin.radius)
          .setTranslation(pin.x, pin.y)
          .setRestitution(0.54)
          .setFriction(0.04)
          .setCollisionGroups(GROUPS_BOARD),
        boardBody,
      );
      this.colliderMeta.set(col.handle, {
        kind: 'pin',
        pinId: pin.id,
        x: pin.x,
        y: pin.y,
      });
    }

    // 6. Bottom 10 metal divider blades + rounded top caps forming 11 slots
    for (const div of this.layout.dividers) {
      const bladeHeight = div.yTop - div.yBottom;
      const bladeCenterY = (div.yTop + div.yBottom) / 2;

      const bladeCol = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(div.thickness / 2, bladeHeight / 2)
          .setTranslation(div.x, bladeCenterY)
          .setRestitution(0.38)
          .setFriction(0.04)
          .setCollisionGroups(GROUPS_BOARD),
        boardBody,
      );
      this.colliderMeta.set(bladeCol.handle, { kind: 'divider', x: div.x, y: bladeCenterY });

      const capCol = this.world.createCollider(
        RAPIER.ColliderDesc.ball(div.capRadius)
          .setTranslation(div.x, div.yTop)
          .setRestitution(0.52)
          .setFriction(0.04)
          .setCollisionGroups(GROUPS_BOARD),
        boardBody,
      );
      this.colliderMeta.set(capCol.handle, { kind: 'divider', x: div.x, y: div.yTop });
    }
  }

  public spawnReadyBall(): number {
    // Ensure there isn't already an unlaunched ball sitting on the plunger
    for (const existing of this.balls.values()) {
      if (existing.inLaunchLane && !existing.launched) {
        return existing.id;
      }
    }

    const spec = BALL_MATERIALS[this.materialKind];
    const id = this.nextBallId++;
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(this.layout.ballSpawnPos.x, this.layout.ballSpawnPos.y)
        .setLinearDamping(spec.linearDamping)
        .setAngularDamping(0.4)
        .setCcdEnabled(true),
    );

    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.ball(MACHINE_CONFIG.ballRadius)
        .setDensity(spec.density)
        .setRestitution(spec.restitution)
        .setFriction(spec.friction)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
        .setCollisionGroups(GROUPS_LAUNCH_BALL),
      body,
    );

    const ball: InternalBall = {
      id,
      body,
      collider,
      inLaunchLane: true,
      launched: false,
      ageSinceLaunch: 0,
      stuckTimer: 0,
      settled: false,
      settledSlot: -1,
      settledTimer: 0,
    };

    this.balls.set(id, ball);
    this.ballByCollider.set(collider.handle, ball);
    this.colliderMeta.set(collider.handle, { kind: 'ball' });
    return id;
  }

  public launchReadyBall(pullRatio: number): boolean {
    const readyBall = this.getReadyBall();
    if (!readyBall) return false;

    const shot = computePlungerShot(pullRatio, this.rng);
    readyBall.body.wakeUp();
    readyBall.body.setLinvel({ x: shot.speedX, y: shot.speedY }, true);
    readyBall.launched = true;
    readyBall.ageSinceLaunch = 0;
    return true;
  }

  public hasReadyBall(): boolean {
    return this.getReadyBall() !== null;
  }

  private getReadyBall(): InternalBall | null {
    for (const ball of this.balls.values()) {
      if (ball.inLaunchLane && !ball.launched) {
        return ball;
      }
    }
    return null;
  }

  public removeBall(ballId: number): void {
    const ball = this.balls.get(ballId);
    if (!ball) return;
    this.ballByCollider.delete(ball.collider.handle);
    this.colliderMeta.delete(ball.collider.handle);
    this.world.removeRigidBody(ball.body);
    this.balls.delete(ballId);
  }

  public clearAllBalls(): void {
    for (const id of [...this.balls.keys()]) {
      this.removeBall(id);
    }
  }

  public getLiveBalls(): LiveBallState[] {
    const result: LiveBallState[] = [];
    for (const ball of this.balls.values()) {
      const pos = ball.body.translation();
      const vel = ball.body.linvel();
      result.push({
        id: ball.id,
        x: pos.x,
        y: pos.y,
        vx: vel.x,
        vy: vel.y,
        inLaunchLane: ball.inLaunchLane,
        settled: ball.settled,
        settledSlot: ball.settledSlot,
      });
    }
    return result;
  }

  /**
   * Advances physics with fixed 120Hz substeps.
   */
  public step(deltaSeconds: number): PhysicsStepEvents {
    const events: PhysicsStepEvents = {
      impacts: [],
      landedSlots: [],
      weakReturns: [],
      exitedLaunchLane: [],
    };

    const clampedDt = Math.min(deltaSeconds, 0.05);
    this.accumulator += clampedDt;
    const fixedDt = 1 / MACHINE_CONFIG.physicsHz;

    while (this.accumulator >= fixedDt) {
      this.accumulator -= fixedDt;
      this.stepSingleTick(fixedDt, events);
    }

    return events;
  }

  private stepSingleTick(dt: number, events: PhysicsStepEvents): void {
    this.world.step(this.eventQueue);

    // Drain collision events for juicy pin sparks & velocity-scaled audio
    this.eventQueue.drainCollisionEvents((h1, h2, started) => {
      if (!started) return;
      const b1 = this.ballByCollider.get(h1);
      const b2 = this.ballByCollider.get(h2);
      const m1 = this.colliderMeta.get(h1);
      const m2 = this.colliderMeta.get(h2);

      if (b1 && b2) {
        const v1 = b1.body.linvel();
        const v2 = b2.body.linvel();
        const speed = Math.hypot(v1.x - v2.x, v1.y - v2.y);
        if (speed > 4) {
          const p1 = b1.body.translation();
          const p2 = b2.body.translation();
          events.impacts.push({
            kind: 'ball',
            x: (p1.x + p2.x) / 2,
            y: (p1.y + p2.y) / 2,
            speed,
          });
        }
        return;
      }

      const activeBall = b1 ?? b2;
      const otherMeta = b1 ? m2 : m1;
      if (!activeBall || !otherMeta) return;

      const vel = activeBall.body.linvel();
      const speed = Math.hypot(vel.x, vel.y);
      if (speed < 3.5) return;

      const pos = activeBall.body.translation();
      events.impacts.push({
        kind: otherMeta.kind === 'ball' ? 'wall' : otherMeta.kind,
        x: otherMeta.x ?? pos.x,
        y: otherMeta.y ?? pos.y,
        speed,
        pinId: otherMeta.pinId,
      });
    });

    const playfieldSpan = this.layout.playfieldRightX - this.layout.leftWallX;
    const slotWidth = playfieldSpan / this.layout.slots.length;
    const slotSensorY = this.layout.slots[0].sensorY;
    const slotTopY = this.layout.slots[0].yTop;

    const toRemove: number[] = [];

    for (const ball of this.balls.values()) {
      const pos = ball.body.translation();
      const vel = ball.body.linvel();

      if (ball.inLaunchLane) {
        if (!ball.launched) continue;

        ball.ageSinceLaunch += dt;

        // Clean exit out of the curved top of the launch lane into the main playfield
        if (pos.x < this.layout.exitLineX || (pos.y > this.layout.exitLineY && pos.x < 15.8)) {
          ball.inLaunchLane = false;
          ball.collider.setCollisionGroups(GROUPS_PLAYFIELD_BALL);
          events.exitedLaunchLane.push(ball.id);
          continue;
        }

        // Weak shot fell back down the launch lane to the plunger rest
        if (
          ball.ageSinceLaunch > 0.28 &&
          pos.y <= this.layout.ballSpawnPos.y + 0.55 &&
          vel.y <= 2.5
        ) {
          ball.launched = false;
          ball.ageSinceLaunch = 0;
          ball.body.setTranslation(this.layout.ballSpawnPos, true);
          ball.body.setLinvel({ x: 0, y: 0 }, true);
          events.weakReturns.push(ball.id);
        }
        continue;
      }

      // Playfield ball logic
      if (!ball.settled) {
        if (pos.y <= slotSensorY && pos.x <= this.layout.playfieldRightX + 0.2) {
          const rawIdx = Math.floor((pos.x - this.layout.leftWallX) / slotWidth);
          const slotIndex = Math.max(0, Math.min(this.layout.slots.length - 1, rawIdx));
          ball.settled = true;
          ball.settledSlot = slotIndex;
          ball.settledTimer = 0;
          events.landedSlots.push({ ballId: ball.id, slotIndex, x: pos.x, y: pos.y });
          continue;
        }

        // Anti-stuck micro vibration if balanced dead-center on top of a pin or divider tip
        const speed = Math.hypot(vel.x, vel.y);
        if (speed < 2.2 && pos.y > slotTopY - 0.8) {
          ball.stuckTimer += dt;
          if (ball.stuckTimer > 0.32) {
            const nudgeDir = this.rng.next() < 0.5 ? -1 : 1;
            ball.body.wakeUp();
            ball.body.setLinvel({ x: nudgeDir * 8.0, y: -3.5 }, true);
            ball.stuckTimer = 0;
          }
        } else {
          ball.stuckTimer = 0;
        }
      } else {
        // Keep settled ball visibly resting in slot briefly, then reclaim
        ball.settledTimer += dt;
        if (ball.settledTimer > 1.15) {
          toRemove.push(ball.id);
        }
      }
    }

    for (const id of toRemove) {
      this.removeBall(id);
    }
  }

  public dispose(): void {
    this.eventQueue.free();
    this.world.free();
  }
}
