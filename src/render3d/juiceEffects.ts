import * as THREE from 'three';
import type { LaneTier } from '../core/types';

interface SparkParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  size: number;
  color: THREE.Color;
}

interface TrailDot {
  active: boolean;
  pos: THREE.Vector3;
  age: number;
  life: number;
  size: number;
}

interface ConfettiPiece {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  age: number;
  life: number;
  color: THREE.Color;
}

interface FloatingBanner {
  sprite: THREE.Sprite;
  age: number;
  life: number;
  startY: number;
  baseScale: number;
}

const MAX_SPARKS = 140;
const MAX_TRAIL = 36;
const MAX_CONFETTI = 90;

const TEMP_MAT4 = new THREE.Matrix4();
const TEMP_SCALE = new THREE.Vector3();
const TEMP_QUAT = new THREE.Quaternion();
const ZERO_SCALE = new THREE.Vector3(0, 0, 0);

/**
 * First-class Game Feel / Juice Effects controller mounted inside machineGroup local space.
 * Zero per-frame heap allocation on sparks, trails, and confetti via preallocated InstancedMesh pools.
 */
export class JuiceEffects {
  public readonly group = new THREE.Group();

  private readonly sparkPool: SparkParticle[] = [];
  private readonly sparkMesh: THREE.InstancedMesh;

  private readonly trailPool: TrailDot[] = [];
  private readonly trailMesh: THREE.InstancedMesh;
  private trailSpawnAccum = 0;

  private readonly confettiPool: ConfettiPiece[] = [];
  private readonly confettiMesh: THREE.InstancedMesh;

  private readonly shockwaveMesh: THREE.Mesh;
  private readonly shockwaveMat: THREE.MeshBasicMaterial;
  private shockwaveAge = 1;

  private readonly pillarMesh: THREE.Mesh;
  private readonly pillarMat: THREE.MeshBasicMaterial;
  private pillarAge = 1;
  private pillarDuration = 1.2;

  private readonly banners: FloatingBanner[] = [];

  // Screen shake intensity (0..1) read by SceneManager
  public shakeIntensity = 0;

  constructor() {
    // 1. Metallic pin-hit sparks
    const sparkGeo = new THREE.OctahedronGeometry(0.24, 0);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkPool.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.25,
        size: 1,
        color: new THREE.Color(0xffd166),
      });
      TEMP_MAT4.makeScale(0, 0, 0);
      this.sparkMesh.setMatrixAt(i, TEMP_MAT4);
      this.sparkMesh.setColorAt(i, new THREE.Color(0xffd166));
    }
    this.group.add(this.sparkMesh);

    // 2. Ball motion glow trail dots
    const trailGeo = new THREE.SphereGeometry(0.42, 10, 8);
    const trailMat = new THREE.MeshBasicMaterial({
      color: 0xfff0c2,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.trailMesh = new THREE.InstancedMesh(trailGeo, trailMat, MAX_TRAIL);
    for (let i = 0; i < MAX_TRAIL; i++) {
      this.trailPool.push({
        active: false,
        pos: new THREE.Vector3(),
        age: 0,
        life: 0.16,
        size: 1,
      });
      TEMP_MAT4.makeScale(0, 0, 0);
      this.trailMesh.setMatrixAt(i, TEMP_MAT4);
    }
    this.group.add(this.trailMesh);

    // 3. 3D Celebration Confetti Fountain
    const confettiGeo = new THREE.PlaneGeometry(0.75, 0.42);
    const confettiMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
    });
    this.confettiMesh = new THREE.InstancedMesh(confettiGeo, confettiMat, MAX_CONFETTI);
    for (let i = 0; i < MAX_CONFETTI; i++) {
      this.confettiPool.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        age: 0,
        life: 1.4,
        color: new THREE.Color(0xffffff),
      });
      TEMP_MAT4.makeScale(0, 0, 0);
      this.confettiMesh.setMatrixAt(i, TEMP_MAT4);
      this.confettiMesh.setColorAt(i, new THREE.Color(0xffffff));
    }
    this.group.add(this.confettiMesh);

    // 4. Launch shockwave ring
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.shockwaveMesh = new THREE.Mesh(new THREE.RingGeometry(0.6, 1.15, 24), this.shockwaveMat);
    this.shockwaveMesh.visible = false;
    this.group.add(this.shockwaveMesh);

    // 5. Winning slot light pillar
    this.pillarMat = new THREE.MeshBasicMaterial({
      color: 0xffd43b,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.pillarMesh = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.9, 18.0, 18, 1, true), this.pillarMat);
    this.pillarMesh.rotation.x = Math.PI / 2;
    this.pillarMesh.visible = false;
    this.group.add(this.pillarMesh);
  }

  public spawnPinSparks(x: number, y: number, speed: number, kind: 'pin' | 'divider' | 'wall' | 'ball'): void {
    const intensity = Math.min(1, Math.max(0.18, (speed - 8) / 70));
    const count = kind === 'divider' ? Math.ceil(3 + intensity * 5) : Math.ceil(2 + intensity * 4);
    const palette =
      kind === 'divider'
        ? [0xffe066, 0xffffff, 0xff922b]
        : kind === 'pin'
          ? [0xffd166, 0xfff3bf, 0xff9f1c]
          : [0xffffff, 0xd0ebff];

    let spawned = 0;
    for (const p of this.sparkPool) {
      if (p.active) continue;
      p.active = true;
      p.pos.set(x, y, 1.55);
      const ang = Math.random() * Math.PI * 2;
      const spd = (10 + Math.random() * 24) * intensity;
      p.vel.set(Math.cos(ang) * spd, Math.sin(ang) * spd, 8 + Math.random() * 14);
      p.age = 0;
      p.life = 0.16 + Math.random() * 0.14;
      p.size = 0.45 + intensity * 0.9;
      p.color.setHex(palette[spawned % palette.length]);
      spawned += 1;
      if (spawned >= count) break;
    }
  }

  public spawnLaunchShockwave(x: number, y: number, pullRatio: number): void {
    this.shockwaveMesh.position.set(x, y, 1.0);
    this.shockwaveMesh.visible = true;
    this.shockwaveAge = 0;
    this.addCameraShake(0.12 + pullRatio * 0.16);
    this.spawnPinSparks(x, y, 50 + pullRatio * 60, 'divider');
  }

  public emitBallTrail(x: number, y: number, speed: number, dt: number): void {
    if (speed < 36) return;
    this.trailSpawnAccum += dt;
    if (this.trailSpawnAccum < 0.014) return;
    this.trailSpawnAccum = 0;

    for (const dot of this.trailPool) {
      if (dot.active) continue;
      dot.active = true;
      dot.pos.set(x, y, 0.55);
      dot.age = 0;
      dot.life = 0.15;
      dot.size = Math.min(1.25, 0.55 + (speed - 36) / 140);
      break;
    }
  }

  public triggerWinCelebration(
    slotX: number,
    slotY: number,
    payout: number,
    tier: LaneTier,
    combo: number,
  ): void {
    // 1. Light pillar surging upward out of the winning channel
    this.pillarMesh.position.set(slotX, slotY, 8.5);
    this.pillarMesh.visible = true;
    this.pillarAge = 0;
    this.pillarDuration = tier === 'rainbow' ? 1.85 : tier === 'gold' ? 1.45 : 1.1;
    this.pillarMat.color.setHex(
      tier === 'rainbow' ? 0x3bc9db : tier === 'gold' ? 0xffc300 : 0xff4d6d,
    );

    // 2. Camera micro-shake scaled to excitement tier
    const shake = tier === 'rainbow' ? 0.85 : tier === 'gold' ? 0.52 : 0.28;
    this.addCameraShake(shake);

    // 3. Burst of confetti from the winning slot
    const confettiCount = tier === 'rainbow' ? 85 : tier === 'gold' ? 52 : 26;
    const colors = [0xff4d6d, 0xffd43b, 0x3bc9db, 0x69db7c, 0xff922b, 0xcc5de8];
    let spawned = 0;
    for (const c of this.confettiPool) {
      if (c.active) continue;
      c.active = true;
      c.pos.set(slotX + (Math.random() - 0.5) * 2.2, slotY + 1.0, 2.0);
      c.vel.set(
        (Math.random() - 0.5) * 28,
        14 + Math.random() * 24,
        18 + Math.random() * 22,
      );
      c.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      c.rotVel.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
      c.age = 0;
      c.life = 1.1 + Math.random() * 0.7;
      c.color.setHex(colors[spawned % colors.length]);
      spawned += 1;
      if (spawned >= confettiCount) break;
    }

    // 4. Bouncy floating 3D payout banner
    const label = combo >= 2 ? `+${payout} 珠!  ${combo}连中!` : `+${payout} 珠!`;
    this.spawnFloatingBanner(slotX, slotY + 5.5, label, tier);
  }

  private spawnFloatingBanner(x: number, y: number, text: string, tier: LaneTier): void {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 160;
    const ctx = canvas.getContext('2d')!;

    ctx.font = '900 72px "Microsoft YaHei", "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.lineWidth = 14;
    ctx.strokeStyle = '#24112e';
    ctx.strokeText(text, 256, 82);

    const grad = ctx.createLinearGradient(0, 30, 0, 128);
    if (tier === 'rainbow') {
      grad.addColorStop(0, '#ff87c3');
      grad.addColorStop(0.5, '#ffe066');
      grad.addColorStop(1, '#66d9e8');
    } else if (tier === 'gold') {
      grad.addColorStop(0, '#fff3bf');
      grad.addColorStop(1, '#ff922b');
    } else {
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(1, '#ffd43b');
    }
    ctx.fillStyle = grad;
    ctx.fillText(text, 256, 82);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(Math.max(-11, Math.min(11, x)), y, 6.5);
    const baseScale = tier === 'rainbow' ? 14.5 : tier === 'gold' ? 12.2 : 10.2;
    sprite.scale.set(baseScale, baseScale * (160 / 512), 1);
    this.group.add(sprite);

    this.banners.push({
      sprite,
      age: 0,
      life: 1.55,
      startY: y,
      baseScale,
    });
  }

  public addCameraShake(amount: number): void {
    this.shakeIntensity = Math.min(1.0, Math.max(this.shakeIntensity, amount));
  }

  public update(dt: number, timeSec: number): void {
    // Decay camera shake smoothly
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.8);

    // Update sparks
    let sparkDirty = false;
    for (let i = 0; i < this.sparkPool.length; i++) {
      const p = this.sparkPool[i];
      if (!p.active) continue;
      sparkDirty = true;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        TEMP_MAT4.makeScale(0, 0, 0);
        this.sparkMesh.setMatrixAt(i, TEMP_MAT4);
        continue;
      }
      p.vel.z -= 48 * dt;
      p.pos.addScaledVector(p.vel, dt);
      const t = 1 - p.age / p.life;
      TEMP_SCALE.setScalar(p.size * t);
      TEMP_MAT4.compose(p.pos, TEMP_QUAT.identity(), TEMP_SCALE);
      this.sparkMesh.setMatrixAt(i, TEMP_MAT4);
      this.sparkMesh.setColorAt(i, p.color);
    }
    if (sparkDirty) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    }

    // Update trail dots
    let trailDirty = false;
    for (let i = 0; i < this.trailPool.length; i++) {
      const dot = this.trailPool[i];
      if (!dot.active) continue;
      trailDirty = true;
      dot.age += dt;
      if (dot.age >= dot.life) {
        dot.active = false;
        TEMP_MAT4.compose(dot.pos, TEMP_QUAT.identity(), ZERO_SCALE);
        this.trailMesh.setMatrixAt(i, TEMP_MAT4);
        continue;
      }
      const s = dot.size * (1 - dot.age / dot.life);
      TEMP_SCALE.setScalar(s);
      TEMP_MAT4.compose(dot.pos, TEMP_QUAT.identity(), TEMP_SCALE);
      this.trailMesh.setMatrixAt(i, TEMP_MAT4);
    }
    if (trailDirty) {
      this.trailMesh.instanceMatrix.needsUpdate = true;
    }

    // Update confetti
    let confDirty = false;
    for (let i = 0; i < this.confettiPool.length; i++) {
      const c = this.confettiPool[i];
      if (!c.active) continue;
      confDirty = true;
      c.age += dt;
      if (c.age >= c.life) {
        c.active = false;
        TEMP_MAT4.makeScale(0, 0, 0);
        this.confettiMesh.setMatrixAt(i, TEMP_MAT4);
        continue;
      }
      c.vel.z -= 44 * dt;
      c.vel.y -= 12 * dt;
      c.vel.multiplyScalar(0.985);
      c.pos.addScaledVector(c.vel, dt);
      c.rot.x += c.rotVel.x * dt;
      c.rot.y += c.rotVel.y * dt;
      c.rot.z += c.rotVel.z * dt;
      const fade = Math.min(1, (1 - c.age / c.life) * 2.5);
      TEMP_QUAT.setFromEuler(c.rot);
      TEMP_SCALE.setScalar(fade);
      TEMP_MAT4.compose(c.pos, TEMP_QUAT, TEMP_SCALE);
      this.confettiMesh.setMatrixAt(i, TEMP_MAT4);
      this.confettiMesh.setColorAt(i, c.color);
    }
    if (confDirty) {
      this.confettiMesh.instanceMatrix.needsUpdate = true;
      if (this.confettiMesh.instanceColor) this.confettiMesh.instanceColor.needsUpdate = true;
    }

    // Update launch shockwave ring
    if (this.shockwaveAge < 1) {
      this.shockwaveAge += dt * 4.5;
      if (this.shockwaveAge >= 1) {
        this.shockwaveMesh.visible = false;
      } else {
        const s = 0.6 + this.shockwaveAge * 3.8;
        this.shockwaveMesh.scale.setScalar(s);
        this.shockwaveMat.opacity = (1 - this.shockwaveAge) * 0.72;
      }
    }

    // Update winning light pillar
    if (this.pillarAge < 1) {
      this.pillarAge += dt / this.pillarDuration;
      if (this.pillarAge >= 1) {
        this.pillarMesh.visible = false;
      } else {
        const fade = Math.sin(Math.min(1, this.pillarAge * 4) * (Math.PI / 2)) * (1 - this.pillarAge);
        this.pillarMat.opacity = fade * 0.55;
        this.pillarMesh.scale.set(1 + this.pillarAge * 0.35, 1, 1 + this.pillarAge * 0.35);
        this.pillarMesh.rotation.y = timeSec * 3.2;
      }
    }

    // Update floating banners (bouncy pop-in + float up)
    for (let i = this.banners.length - 1; i >= 0; i--) {
      const b = this.banners[i];
      b.age += dt;
      if (b.age >= b.life) {
        this.group.remove(b.sprite);
        b.sprite.material.map?.dispose();
        b.sprite.material.dispose();
        this.banners.splice(i, 1);
        continue;
      }
      const t = b.age / b.life;
      // Elastic pop-in during first 18% of lifetime
      const pop = t < 0.18 ? 0.4 + Math.sin((t / 0.18) * (Math.PI * 0.65)) * 0.85 : 1.05;
      b.sprite.scale.set(b.baseScale * pop, b.baseScale * pop * (160 / 512), 1);
      b.sprite.position.y = b.startY + t * 8.5;
      b.sprite.material.opacity = t > 0.7 ? (1 - t) / 0.3 : 1;
    }
  }
}
