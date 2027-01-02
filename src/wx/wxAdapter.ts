export interface WxSystemMetrics {
  width: number;
  height: number;
  dpr: number;
  capsuleTop: number;
  capsuleHeight: number;
  capsuleLeft: number;
}

export interface WxTouchEvent {
  touches: Array<{ clientX: number; clientY: number; identifier: number }>;
  changedTouches: Array<{ clientX: number; clientY: number; identifier: number }>;
}

export interface WxGlobalApi {
  createCanvas: () => HTMLCanvasElement;
  createImage: () => HTMLImageElement;
  getWindowInfo?: () => {
    windowWidth: number;
    windowHeight: number;
    pixelRatio: number;
    statusBarHeight?: number;
  };
  getSystemInfoSync?: () => {
    windowWidth: number;
    windowHeight: number;
    pixelRatio: number;
    statusBarHeight?: number;
  };
  getMenuButtonBoundingClientRect?: () => {
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
    height: number;
  };
  onTouchStart: (cb: (e: WxTouchEvent) => void) => void;
  onTouchMove: (cb: (e: WxTouchEvent) => void) => void;
  onTouchEnd: (cb: (e: WxTouchEvent) => void) => void;
  onTouchCancel: (cb: (e: WxTouchEvent) => void) => void;
  onShow?: (cb: () => void) => void;
  onHide?: (cb: () => void) => void;
  showShareMenu?: (opts: { withShareTicket?: boolean; menus?: string[] }) => void;
  onShareAppMessage?: (cb: () => { title: string }) => void;
  getOpenDataContext?: () => {
    canvas: HTMLCanvasElement;
    postMessage: (msg: Record<string, unknown>) => void;
  };
}

/**
 * Installs a lightweight DOM/BOM shim for Three.js + GLTFLoader + CanvasTexture on WeChat Mini Game.
 * Returns the primary screen canvas and layout metrics aligned with WeChat's native top-right capsule.
 */
export function initWeChatAdapter(): {
  wx: WxGlobalApi;
  mainCanvas: HTMLCanvasElement;
  container: HTMLElement;
  metrics: WxSystemMetrics;
} {
  const g = globalThis as Record<string, unknown>;
  const wx = g.wx as WxGlobalApi;
  if (!wx || typeof wx.createCanvas !== 'function') {
    throw new Error('WeChat Mini Game runtime (wx.createCanvas) is not available');
  }

  const winInfo =
    typeof wx.getWindowInfo === 'function'
      ? wx.getWindowInfo()
      : typeof wx.getSystemInfoSync === 'function'
        ? wx.getSystemInfoSync()
        : { windowWidth: 390, windowHeight: 844, pixelRatio: 2, statusBarHeight: 44 };

  const width = winInfo.windowWidth || 390;
  const height = winInfo.windowHeight || 844;
  const dpr = Math.min(winInfo.pixelRatio || 2, 2);

  let capsuleTop = (winInfo.statusBarHeight ?? 40) + 4;
  let capsuleHeight = 32;
  let capsuleLeft = width - 96;
  try {
    if (typeof wx.getMenuButtonBoundingClientRect === 'function') {
      const rect = wx.getMenuButtonBoundingClientRect();
      if (rect && rect.height > 0) {
        capsuleTop = rect.top;
        capsuleHeight = rect.height;
        capsuleLeft = rect.left;
      }
    }
  } catch {
    // fallback to safe defaults
  }

  const mainCanvas = wx.createCanvas();
  mainCanvas.width = Math.round(width * dpr);
  mainCanvas.height = Math.round(height * dpr);

  const polyfillRoundRect = (ctx: Record<string, unknown>) => {
    if (!ctx || typeof ctx.roundRect === 'function') return;
    const fn = function (
      this: CanvasRenderingContext2D,
      x: number,
      y: number,
      w: number,
      h: number,
      radii: number | number[] = 0,
    ) {
      const raw = Array.isArray(radii) ? radii[0] ?? 0 : radii;
      const r = Math.max(0, Math.min(raw, Math.abs(w) / 2, Math.abs(h) / 2));
      this.moveTo(x + r, y);
      this.arcTo(x + w, y, x + w, y + h, r);
      this.arcTo(x + w, y + h, x, y + h, r);
      this.arcTo(x, y + h, x, y, r);
      this.arcTo(x, y, x + w, y, r);
      this.closePath();
    };
    try {
      const proto = Object.getPrototypeOf(ctx);
      if (proto && typeof proto.roundRect !== 'function') {
        proto.roundRect = fn;
      }
    } catch {
      // ignore non-extensible prototype
    }
    if (typeof ctx.roundRect !== 'function') {
      ctx.roundRect = fn;
    }
  };

  const patchCanvasElement = (canvas: HTMLCanvasElement, isMain: boolean) => {
    const c = canvas as unknown as Record<string, unknown>;
    if (!c.style) {
      c.style = { width: `${width}px`, height: `${height}px` };
    }
    if (typeof c.addEventListener !== 'function') {
      c.addEventListener = () => {};
    }
    if (typeof c.removeEventListener !== 'function') {
      c.removeEventListener = () => {};
    }
    if (typeof c.getBoundingClientRect !== 'function') {
      c.getBoundingClientRect = () => ({
        left: 0,
        top: 0,
        right: isMain ? width : canvas.width,
        bottom: isMain ? height : canvas.height,
        width: isMain ? width : canvas.width,
        height: isMain ? height : canvas.height,
      });
    }
    if (!isMain && typeof c.getContext === 'function') {
      const origGetContext = (c.getContext as (...args: unknown[]) => unknown).bind(canvas);
      c.getContext = (type: string, ...rest: unknown[]) => {
        const ctx = origGetContext(type, ...rest) as Record<string, unknown> | null;
        if (type === '2d' && ctx) {
          polyfillRoundRect(ctx);
        }
        return ctx;
      };
    }
    return canvas;
  };

  patchCanvasElement(mainCanvas, true);

  const createElement = (tag: string) => {
    const lower = tag.toLowerCase();
    if (lower === 'canvas') {
      return patchCanvasElement(wx.createCanvas(), false);
    }
    if (lower === 'img' || lower === 'image') {
      return wx.createImage();
    }
    return {
      style: {},
      addEventListener: () => {},
      removeEventListener: () => {},
      appendChild: () => {},
      removeChild: () => {},
    };
  };

  if (!g.window) {
    g.window = g;
  }
  const win = g.window as Record<string, unknown>;
  win.innerWidth = width;
  win.innerHeight = height;
  win.devicePixelRatio = dpr;
  if (typeof win.addEventListener !== 'function') win.addEventListener = () => {};
  if (typeof win.removeEventListener !== 'function') win.removeEventListener = () => {};

  if (!g.self) g.self = win;
  if (!g.document) {
    g.document = {
      createElement,
      createElementNS: (_ns: string, tag: string) => createElement(tag),
      body: { appendChild: () => {}, removeChild: () => {} },
      documentElement: { style: {} },
    };
  }
  if (!g.Image) {
    g.Image = function WxImage() {
      return wx.createImage();
    };
  }
  if (!g.navigator) {
    g.navigator = { userAgent: 'WeChatMiniGame', platform: 'WeChat' };
  }
  if (!g.performance || typeof (g.performance as { now?: unknown }).now !== 'function') {
    g.performance = { now: () => Date.now() };
  }

  // Lightweight UTF-8 TextDecoder fallback for older WeChat JS runtimes (used by GLTFLoader / Rapier)
  if (typeof g.TextDecoder === 'undefined') {
    g.TextDecoder = class SimpleUtf8Decoder {
      decode(input?: ArrayBufferView | ArrayBuffer): string {
        if (!input) return '';
        const bytes =
          input instanceof ArrayBuffer
            ? new Uint8Array(input)
            : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
        let out = '';
        let i = 0;
        while (i < bytes.length) {
          const c = bytes[i++];
          if (c < 128) {
            out += String.fromCharCode(c);
          } else if (c > 191 && c < 224) {
            const c2 = bytes[i++];
            out += String.fromCharCode(((c & 31) << 6) | (c2 & 63));
          } else if (c > 223 && c < 240) {
            const c2 = bytes[i++];
            const c3 = bytes[i++];
            out += String.fromCharCode(((c & 15) << 12) | ((c2 & 63) << 6) | (c3 & 63));
          } else {
            const c2 = bytes[i++];
            const c3 = bytes[i++];
            const c4 = bytes[i++];
            const cp = (((c & 7) << 18) | ((c2 & 63) << 12) | ((c3 & 63) << 6) | (c4 & 63)) - 0x10000;
            out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
          }
        }
        return out;
      }
    };
  }

  const container = {
    clientWidth: width,
    clientHeight: height,
    appendChild: () => {},
    removeChild: () => {},
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      right: width,
      bottom: height,
      width,
      height,
    }),
  } as unknown as HTMLElement;

  return {
    wx,
    mainCanvas,
    container,
    metrics: {
      width,
      height,
      dpr,
      capsuleTop,
      capsuleHeight,
      capsuleLeft,
    },
  };
}
