import * as THREE from 'three';

interface ActiveCardAnim {
  mesh: THREE.Mesh;
  delay: number;
  elapsed: number;
  duration: number;
  fanOffsetX: number;
  fanOffsetY: number;
  fanOffsetZ: number;
  fanRotZ: number;
  spawnedSparks: boolean;
}

interface CardSpark {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  size: number;
  color: THREE.Color;
}

const MAX_VISUAL_CARDS = 7;
const MAX_CARD_SPARKS = 48;
const TMP_MAT4 = new THREE.Matrix4();
const TMP_SCALE = new THREE.Vector3(1, 1, 1);
const ID_QUAT = new THREE.Quaternion();

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/**
 * Top-crown physical Card Dispenser Slot + juicy multi-card 3D 弹珠卡 fan-out,
 * celebratory spark bursts, floating "+N 张弹珠卡" pop badge, and coordinated hand pickup!
 */
export class CardDispenser3D {
  public readonly group = new THREE.Group();
  private readonly slotLedMat: THREE.MeshStandardMaterial;
  private readonly cardPool: THREE.Mesh[] = [];
  private readonly activeCards: ActiveCardAnim[] = [];

  private readonly sparkPool: CardSpark[] = [];
  private readonly sparkMesh: THREE.InstancedMesh;

  private readonly badgeSprite: THREE.Sprite;
  private readonly badgeCanvas: HTMLCanvasElement;
  private readonly badgeTex: THREE.CanvasTexture;
  private badgeTimer = 0;
  private badgeMaxTime = 2.0;

  private readonly slotPos: THREE.Vector3;
  private readonly hoverPos: THREE.Vector3;
  private readonly pocketPos = new THREE.Vector3(-18.5, -45.5, 8.5);
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();

  constructor(topApexY: number) {
    // Positioned cleanly on the front lip of the top crown bezel directly above the "快乐弹珠球" headboard!
    this.slotPos = new THREE.Vector3(0, topApexY + 2.45, 24.65);
    this.hoverPos = new THREE.Vector3(-3.0, topApexY - 12.5, 14.8);

    // 1. Metallic Card Dispenser Housing & Recessed Slot
    const slotGroup = new THREE.Group();
    slotGroup.position.copy(this.slotPos);
    slotGroup.rotation.x = Math.PI * 0.42;

    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x22252c,
      metalness: 0.78,
      roughness: 0.28,
    });
    const housing = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.55, 1.05), housingMat);
    housing.castShadow = true;
    slotGroup.add(housing);

    const slit = new THREE.Mesh(
      new THREE.BoxGeometry(7.8, 0.42, 1.12),
      new THREE.MeshBasicMaterial({ color: 0x050608 }),
    );
    slit.position.set(0, -0.1, 0.04);
    slotGroup.add(slit);

    this.slotLedMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: new THREE.Color(0x38bdf8),
      emissiveIntensity: 0.85,
      roughness: 0.2,
      toneMapped: false,
    });
    const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.18, 1.14), this.slotLedMat);
    ledStrip.position.set(0, 0.42, 0.05);
    slotGroup.add(ledStrip);
    this.group.add(slotGroup);

    // 2. Pool of up to 7 physical 3D 弹珠卡 meshes for juicy multi-card fan ejection!
    const cardTex = this.createCardTexture();
    const cardMat = new THREE.MeshPhysicalMaterial({
      map: cardTex,
      roughness: 0.20,
      metalness: 0.14,
      clearcoat: 0.9,
      clearcoatRoughness: 0.10,
    });
    const edgeMat = new THREE.MeshStandardMaterial({
      color: 0xd8c8f0,
      roughness: 0.32,
      metalness: 0.15,
    });
    const cardGeo = new THREE.BoxGeometry(7.0, 4.4, 0.1);
    const cardMats = [edgeMat, edgeMat, edgeMat, edgeMat, cardMat, cardMat];
    for (let i = 0; i < MAX_VISUAL_CARDS; i++) {
      const m = new THREE.Mesh(cardGeo, cardMats);
      m.castShadow = true;
      m.visible = false;
      this.group.add(m);
      this.cardPool.push(m);
    }

    // 3. Golden & lavender spark burst pool at the dispenser mouth
    const sparkGeo = new THREE.OctahedronGeometry(0.28, 0);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_CARD_SPARKS);
    this.sparkMesh.frustumCulled = false;
    for (let i = 0; i < MAX_CARD_SPARKS; i++) {
      this.sparkPool.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.4,
        size: 1,
        color: new THREE.Color(0xffd43b),
      });
      TMP_MAT4.makeScale(0, 0, 0);
      this.sparkMesh.setMatrixAt(i, TMP_MAT4);
      this.sparkMesh.setColorAt(i, new THREE.Color(0xffd43b));
    }
    this.group.add(this.sparkMesh);

    // 4. Floating elastic "★ 弹珠卡 +N ★" pop badge above the fanned cards
    this.badgeCanvas = document.createElement('canvas');
    this.badgeCanvas.width = 512;
    this.badgeCanvas.height = 144;
    this.badgeTex = new THREE.CanvasTexture(this.badgeCanvas);
    this.badgeTex.colorSpace = THREE.SRGBColorSpace;
    this.badgeSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.badgeTex,
        transparent: true,
        depthTest: false,
        toneMapped: false,
      }),
    );
    this.badgeSprite.visible = false;
    this.group.add(this.badgeSprite);
  }

  private redrawBadge(count: number): void {
    const ctx = this.badgeCanvas.getContext('2d')!;
    const w = this.badgeCanvas.width;
    const h = this.badgeCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.save();
    ctx.fillStyle = 'rgba(18, 14, 28, 0.92)';
    ctx.strokeStyle = count >= 3 ? '#ffd43b' : '#a3e635';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.roundRect(18, 14, w - 36, h - 28, 36);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 54px "Microsoft YaHei", "Segoe UI", sans-serif';
    const grad = ctx.createLinearGradient(0, 26, 0, h - 26);
    grad.addColorStop(0, '#fef08a');
    grad.addColorStop(1, '#a3e635');
    ctx.fillStyle = grad;
    ctx.fillText(`★ 弹珠卡 +${count} ★`, w / 2, h / 2 + 2);
    ctx.restore();

    this.badgeTex.needsUpdate = true;
  }

  private createCardTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 320;
    const ctx = canvas.getContext('2d')!;

    // 1. Lavender-violet base + crisp herringbone/chevron pattern
    ctx.fillStyle = '#a89ac8';
    ctx.fillRect(0, 0, 512, 320);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 2;
    for (let x = -32; x < 544; x += 28) {
      for (let y = -28; y < 340; y += 24) {
        ctx.beginPath();
        ctx.moveTo(x, y + 12);
        ctx.lineTo(x + 14, y);
        ctx.lineTo(x + 28, y + 12);
        ctx.stroke();
      }
    }

    // 2. Bottom signature blue & white diagonal stripe strip
    const stripeY = 286;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, stripeY, 512, 34);
    ctx.clip();
    ctx.fillStyle = '#5c85c6';
    ctx.fillRect(0, stripeY, 512, 34);
    for (let x = -40; x < 560; x += 56) {
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.moveTo(x, stripeY + 34);
      ctx.lineTo(x + 18, stripeY);
      ctx.lineTo(x + 36, stripeY);
      ctx.lineTo(x + 18, stripeY + 34);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(x + 22, stripeY + 34);
      ctx.lineTo(x + 40, stripeY);
      ctx.lineTo(x + 54, stripeY);
      ctx.lineTo(x + 36, stripeY + 34);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // 3. Left transparent die-cut sticker emblem (our cutout v1 sticker icon!)
    const mx = 122;
    const my = 126;
    const mr = 64;
    const drawIconFrame = (loadedImg?: HTMLImageElement) => {
      ctx.save();
      if (loadedImg) {
        // Re-clear the emblem area with subtle card lavender tint before stamping the transparent sticker
        const size = (mr + 10) * 2;
        ctx.drawImage(loadedImg, mx - size / 2, my - size / 2, size, size);
      } else {
        ctx.beginPath();
        ctx.arc(mx, my, mr + 5, 0, Math.PI * 2);
        ctx.fillStyle = '#f1f0ea';
        ctx.fill();
        const mGrad = ctx.createRadialGradient(mx - 18, my - 20, 8, mx, my, mr);
        mGrad.addColorStop(0, '#d9f99d');
        mGrad.addColorStop(0.55, '#84cc16');
        mGrad.addColorStop(1, '#4d7c0f');
        ctx.beginPath();
        ctx.arc(mx, my, mr - 2, 0, Math.PI * 2);
        ctx.fillStyle = mGrad;
        ctx.fill();
      }
      ctx.restore();
    };
    drawIconFrame();

    // 4. Right bold lime-green outlined title "快乐弹珠球"
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '900 54px "Microsoft YaHei", sans-serif';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#1e293b';
    ctx.strokeText('快乐弹珠球', 206, 114);
    ctx.fillStyle = '#a3e635';
    ctx.fillText('快乐弹珠球', 206, 114);

    ctx.fillStyle = '#dc2626';
    ctx.fillRect(208, 152, 240, 5);
    ctx.fillStyle = '#1e293b';
    ctx.font = '900 16px "Consolas", sans-serif';
    ctx.fillText('KUAI LE DAN ZHU QIU', 210, 144);

    // 5. Bottom-left bold "1 弹珠卡" badge
    ctx.font = '900 52px "Microsoft YaHei", sans-serif';
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#1e293b';
    ctx.strokeText('1 弹珠卡', 44, 244);
    ctx.fillStyle = '#bef264';
    ctx.fillText('1 弹珠卡', 44, 244);

    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.font = 'bold 17px "Microsoft YaHei", sans-serif';
    ctx.fillText('永久有效 · 可兑换弹珠或皮肤', 476, 232);
    ctx.fillText('每获 25 珠自动出 1 张卡', 476, 256);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;

    // Async overlay our original sticker emblem PNG onto the card (WeChat subpackage or Web public/textures)
    try {
      const wxApi = (globalThis as unknown as { wx?: { createImage?: () => HTMLImageElement } }).wx;
      const isWx = Boolean(wxApi && typeof wxApi.createImage === 'function');
      const iconImg = isWx ? wxApi!.createImage!() : typeof Image !== 'undefined' ? new Image() : null;
      if (iconImg) {
        iconImg.onload = () => {
          drawIconFrame(iconImg);
          tex.needsUpdate = true;
        };
        iconImg.src = isWx
          ? 'subpackages/assets/textures/card_icon.png'
          : `${import.meta.env.BASE_URL || '/'}textures/card_icon.png`;
      }
    } catch {
      // keep clean vector fallback
    }

    return tex;
  }

  private emitSlotSparks(burstCount: number): void {
    const palette = [0xffd43b, 0xa3e635, 0x66e3ff, 0xc084fc];
    let spawned = 0;
    for (const s of this.sparkPool) {
      if (s.active) continue;
      s.active = true;
      s.pos.set(
        this.slotPos.x + (Math.random() - 0.5) * 6.5,
        this.slotPos.y - 0.4,
        this.slotPos.z + 0.4,
      );
      const ang = (Math.random() - 0.5) * Math.PI;
      const spd = 8 + Math.random() * 14;
      s.vel.set(Math.sin(ang) * spd, -6 - Math.random() * 10, 4 + Math.random() * 10);
      s.age = 0;
      s.life = 0.35 + Math.random() * 0.25;
      s.size = 0.7 + Math.random() * 0.85;
      s.color.setHex(palette[spawned % palette.length]);
      spawned += 1;
      if (spawned >= burstCount) break;
    }
  }

  public triggerCardEject(count = 1): void {
    const total = Math.max(1, Math.floor(count));
    const visualCount = Math.min(MAX_VISUAL_CARDS, total);

    // Reset any prior meshes cleanly
    for (const m of this.cardPool) m.visible = false;
    this.activeCards.length = 0;

    const stagger = visualCount > 1 ? 0.105 : 0;
    for (let i = 0; i < visualCount; i++) {
      const centerOffset = i - (visualCount - 1) * 0.5;
      const mesh = this.cardPool[i];
      mesh.position.copy(this.slotPos);
      mesh.visible = false;

      this.activeCards.push({
        mesh,
        delay: i * stagger,
        elapsed: 0,
        duration: 1.9 + (visualCount - 1) * 0.06,
        fanOffsetX: centerOffset * 2.45,
        fanOffsetY: -Math.abs(centerOffset) * 0.45,
        fanOffsetZ: i * 0.32,
        fanRotZ: -centerOffset * 0.14 - 0.04,
        spawnedSparks: false,
      });
    }

    this.redrawBadge(total);
    this.badgeMaxTime = 2.05 + (visualCount - 1) * stagger;
    this.badgeTimer = this.badgeMaxTime;
    this.badgeSprite.visible = true;
    this.emitSlotSparks(14);
  }

  public update(dt: number, timeSec: number): void {
    const isEjecting = this.activeCards.length > 0;

    if (!isEjecting) {
      const idlePulse = 0.55 + 0.15 * Math.sin(timeSec * 3.0);
      this.slotLedMat.color.setHex(0x38bdf8);
      this.slotLedMat.emissive.setHex(0x38bdf8);
      this.slotLedMat.emissiveIntensity = idlePulse;
    } else {
      const strobe = 0.72 + 0.28 * Math.sin(timeSec * 30);
      this.slotLedMat.color.setHex(0xffd43b);
      this.slotLedMat.emissive.setHex(0xffd43b);
      this.slotLedMat.emissiveIntensity = 2.8 * strobe;
    }

    // 1. Update fanned multi-card animations
    for (let i = this.activeCards.length - 1; i >= 0; i--) {
      const c = this.activeCards[i];
      if (c.delay > 0) {
        c.delay -= dt;
        continue;
      }
      if (!c.spawnedSparks) {
        c.spawnedSparks = true;
        c.mesh.visible = true;
        this.emitSlotSparks(8);
      }

      c.elapsed += dt;
      const p = c.elapsed / c.duration;
      if (p >= 1) {
        c.mesh.visible = false;
        this.activeCards.splice(i, 1);
        continue;
      }

      this.tmpTarget.set(
        this.hoverPos.x + c.fanOffsetX,
        this.hoverPos.y + c.fanOffsetY,
        this.hoverPos.z + c.fanOffsetZ,
      );

      if (p < 0.30) {
        // Phase 1: Juicy spring overshoot burst out of the crown slot into a poker fan!
        const u = p / 0.30;
        const ease = easeOutBack(u);
        this.tmpPos.lerpVectors(this.slotPos, this.tmpTarget, ease);
        c.mesh.position.copy(this.tmpPos);
        c.mesh.rotation.set(
          0.32 + (1 - Math.min(1, u)) * 1.15,
          Math.sin(u * Math.PI) * 0.42,
          c.fanRotZ * Math.min(1, u),
        );
        c.mesh.scale.setScalar(0.45 + 0.68 * Math.min(1.08, ease));
      } else if (p < 0.66) {
        // Phase 2: Shimmering showcase hover in fan formation while left hand reaches up
        const u = (p - 0.30) / 0.36;
        c.mesh.position.set(
          this.tmpTarget.x,
          this.tmpTarget.y + Math.sin(u * Math.PI * 2 + i * 0.5) * 0.4,
          this.tmpTarget.z + Math.sin(u * Math.PI) * 0.5,
        );
        c.mesh.rotation.set(0.32, Math.sin(u * Math.PI * 2 + i * 0.4) * 0.22, c.fanRotZ);
        c.mesh.scale.setScalar(1.12);
      } else {
        // Phase 3: Swept cleanly down into player's pocket in a tight stack!
        const u = (p - 0.66) / 0.34;
        const ease = u * u;
        c.mesh.position.lerpVectors(this.tmpTarget, this.pocketPos, ease);
        c.mesh.rotation.set(0.32 + ease * 0.65, ease * 0.55, c.fanRotZ * (1 - ease) - ease * 0.35);
        c.mesh.scale.setScalar(1.12 * (1 - ease * 0.6));
      }
    }

    // 2. Update floating "+N 弹珠卡" elastic badge
    if (this.badgeTimer > 0) {
      this.badgeTimer = Math.max(0, this.badgeTimer - dt);
      const age = this.badgeMaxTime - this.badgeTimer;
      const pop = age < 0.22 ? easeOutBack(age / 0.22) : 1.0;
      const fade = this.badgeTimer < 0.35 ? this.badgeTimer / 0.35 : 1.0;
      this.badgeSprite.position.set(
        this.hoverPos.x,
        this.hoverPos.y + 4.4 + (1 - fade) * 1.4,
        this.hoverPos.z + 2.8,
      );
      this.badgeSprite.scale.set(11.2 * pop, 3.15 * pop, 1);
      this.badgeSprite.material.opacity = fade;
      this.badgeSprite.visible = this.badgeTimer > 0.01;
    }

    // 3. Update slot celebratory sparks
    let sparkDirty = false;
    for (let i = 0; i < this.sparkPool.length; i++) {
      const s = this.sparkPool[i];
      if (!s.active) continue;
      sparkDirty = true;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        TMP_MAT4.makeScale(0, 0, 0);
        this.sparkMesh.setMatrixAt(i, TMP_MAT4);
        continue;
      }
      s.vel.z -= 28 * dt;
      s.pos.addScaledVector(s.vel, dt);
      const t = 1 - s.age / s.life;
      TMP_SCALE.setScalar(s.size * t);
      TMP_MAT4.compose(s.pos, ID_QUAT, TMP_SCALE);
      this.sparkMesh.setMatrixAt(i, TMP_MAT4);
      this.sparkMesh.setColorAt(i, s.color);
    }
    if (sparkDirty) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    }
  }
}
