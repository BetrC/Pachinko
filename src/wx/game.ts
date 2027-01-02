import * as THREE from 'three';
import { SimulatorEngine } from '../engine/simulatorEngine';
import { WeChatCanvasHud } from './canvasHud';
import { initWeChatAdapter } from './wxAdapter';

/**
 * WeChat Mini Game entry point (`dist-wx/game.js`).
 * Runs 100% natively on wx.createCanvas() + Rapier2D WXWebAssembly + Three.js + Canvas 2D HUD (zero React DOM).
 */
function bootstrapWeChatMiniGame(): void {
  const { wx, mainCanvas, container, metrics } = initWeChatAdapter();

  // Create WebGLRenderer immediately so we can render an instant Loading Progress Bar on frame 1 (zero black screen!)
  const sharedRenderer = new THREE.WebGLRenderer({
    canvas: mainCanvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  sharedRenderer.setPixelRatio(metrics.dpr);
  sharedRenderer.setSize(metrics.width, metrics.height, false);

  let engine: SimulatorEngine | null = null;

  const hud = new WeChatCanvasHud(wx, metrics, {
    onEnterGame: () => engine?.setLobbyMode(false),
    onReturnLobby: () => engine?.setLobbyMode(true),
    onToggleMute: () => {
      if (!engine) return;
      engine.setMuted(!engine.getSnapshot().muted);
    },
    onToggleBgm: () => {
      if (!engine) return;
      engine.setBgmEnabled(!engine.getSnapshot().bgmEnabled);
    },
    onSetVolume: (volume) => {
      engine?.setVolume(volume);
    },
    onToggleVibration: () => {
      if (!engine) return;
      engine.setVibrationEnabled(!engine.getSnapshot().vibrationEnabled);
    },
    onToggleCamera: () => {
      if (!engine) return;
      const cur = engine.getSnapshot().cameraMode;
      engine.setCameraMode(cur === 'seated' ? 'topdown' : 'seated');
    },
    onToggleAutoContinue: () => {
      if (!engine) return;
      engine.setAutoContinue(!engine.getSnapshot().autoContinue);
    },
    onSkipPayout: () => engine?.skipPendingPayout(),
    onClaimDailyFree: () => {
      engine?.claimDailyFreeBalls();
    },
    onExchangeCard: () => {
      engine?.exchangeCardForBalls(1);
    },
    onBuyOrEquipSkin: (skinId) => {
      engine?.buyOrEquipSkin(skinId);
    },
  });

  // Render frame-1 loading screen immediately!
  hud.renderLoading(sharedRenderer, 0.08, '正在启动快乐弹珠球...');

  engine = new SimulatorEngine(
    container,
    (snapshot) => {
      hud.updateSnapshot(snapshot);
    },
    {
      canvas: mainCanvas,
      renderer: sharedRenderer,
      isWeChatMiniGame: true,
      onPostRender: (renderer) => hud.render(renderer),
    },
    (toastMsg) => {
      hud.showToast(toastMsg);
    },
  );

  // Route WeChat touch events: HUD modal/pill first, then 3D cabinet & right-hand plunger drag!
  let hudCapturedTouch = false;
  wx.onTouchStart((e) => {
    engine?.unlockAudio();
    const t = e.changedTouches?.[0] || e.touches?.[0];
    if (!t) return;
    if (hud.handleTap(t.clientX, t.clientY)) {
      hudCapturedTouch = true;
      return;
    }
    hudCapturedTouch = false;
    engine?.handleTouchStart(t.clientX, t.clientY);
  });

  wx.onTouchMove((e) => {
    if (hudCapturedTouch) return;
    const t = e.changedTouches?.[0] || e.touches?.[0];
    if (!t) return;
    engine?.handleTouchMove(t.clientX, t.clientY);
  });

  const endTouch = () => {
    if (hudCapturedTouch) {
      hudCapturedTouch = false;
      return;
    }
    engine?.handleTouchEnd();
  };
  wx.onTouchEnd(endTouch);
  wx.onTouchCancel(endTouch);

  // WeChat Mini Game lifecycle & native share
  wx.onHide?.(() => engine?.setPaused(true));
  wx.onShow?.(() => engine?.setPaused(false));
  wx.showShareMenu?.({
    withShareTicket: true,
    menus: ['shareAppMessage', 'shareTimeline'],
  });
  wx.onShareAppMessage?.(() => ({
    title: '快乐弹珠球 · 每日领200珠，来挑战你的手气！',
  }));

  engine
    .start((progress, label) => {
      hud.renderLoading(sharedRenderer, progress, label);
    })
    .catch((err) => {
      console.error('[HappyPachinko] Engine start failed:', err);
    });
}

bootstrapWeChatMiniGame();
