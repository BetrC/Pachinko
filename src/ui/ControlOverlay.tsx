import { MACHINE_CONFIG } from '../config/machineConfig';
import type { MachineSnapshot } from '../core/types';

interface ControlOverlayProps {
  snapshot: MachineSnapshot;
  onFeedOne: () => void;
  onFeedFive: () => void;
  onConfirmStart: () => void;
  onCollectPayout: () => void;
  onBuyPack: () => void;
  onBeginCharge: () => void;
  onReleaseCharge: () => void;
}

/**
 * Scheme-1 right-margin glowing force light-bar + crisp live bottom step-guide bar.
 */
export function ControlOverlay({
  snapshot,
  onFeedOne,
  onFeedFive,
  onConfirmStart,
  onCollectPayout,
  onBuyPack,
  onBeginCharge,
  onReleaseCharge,
}: ControlOverlayProps) {
  const isReadyToLaunch = snapshot.phase === 'READY_TO_LAUNCH';
  const isWaiting = snapshot.phase === 'IDLE' || snapshot.phase === 'ROUND_MISS';
  const hasUncollectedRewards = snapshot.payoutTrayBalls > 0 && snapshot.pendingPayoutBalls === 0;
  const needsPack =
    isWaiting &&
    snapshot.basketBalls === 0 &&
    snapshot.stagedBetBalls === 0 &&
    snapshot.inFunnelBalls === 0 &&
    snapshot.payoutTrayBalls === 0 &&
    snapshot.pendingPayoutBalls === 0;
  const canBuyPack = needsPack && snapshot.cashYen >= MACHINE_CONFIG.packPriceYen;
  const pullPercent = Math.round(snapshot.pullRatio * 100);

  return (
    <>
      <div
        className={`guide-bar ${snapshot.pendingPayoutBalls > 0 || hasUncollectedRewards ? 'guide-win' : ''}`}
        role="status"
        aria-live="polite"
      >
        {snapshot.pendingPayoutBalls > 0 ? (
          <span className="guide-step guide-active">
            🎉 出珠口瀑布吐珠中！剩余 {snapshot.pendingPayoutBalls} 颗正落入下方独立接珠盘...
          </span>
        ) : hasUncollectedRewards ? (
          <button type="button" className="guide-buy-inline" onClick={onCollectPayout}>
            ✨ 下方出珠盘有 +{snapshot.payoutTrayBalls} 颗奖励珠 · 点此或点击下盘 / 按 E 收进左篮
          </button>
        ) : snapshot.phase === 'BET_SPINNING' ? (
          <span className="guide-step guide-active">
            ✨ 已锁注 {snapshot.activeBet} 颗 · 底部 11 道跑马灯亮灯中...
          </span>
        ) : isReadyToLaunch ? (
          <>
            <span className="guide-step">
              {snapshot.weakShotReturned ? '力度太轻已回退（不扣珠）' : `本局已放 ${snapshot.activeBet} 珠`}
            </span>
            <span className="guide-arrow">→</span>
            <span className="guide-step guide-active">
              拖右下 <strong>3D 弹簧杆</strong> 或 长按 <kbd>Space</kbd> / 右灯条蓄力发射
            </span>
          </>
        ) : snapshot.phase === 'BALL_IN_PLAY' ? (
          <span className="guide-step guide-active">⚡ 钢珠下落中 · 落入亮灯道即可从下盘狂吐奖励</span>
        ) : canBuyPack ? (
          <button type="button" className="guide-buy-inline" onClick={onBuyPack}>
            左篮珠尽 · 点此花 ¥{MACHINE_CONFIG.packPriceYen} 再购 {MACHINE_CONFIG.packBallCount} 颗（或按 C 作弊吐 25 珠）
          </button>
        ) : snapshot.stagedBetBalls > 0 || snapshot.inFunnelBalls > 0 ? (
          <>
            <button type="button" className="guide-mini-btn" onClick={onFeedOne}>
              +1 放珠
            </button>
            <button type="button" className="guide-mini-btn" onClick={onFeedFive}>
              +5 连投
            </button>
            <span className="guide-arrow">→</span>
            <button type="button" className="guide-buy-inline" onClick={onConfirmStart}>
              已入洞 {snapshot.stagedBetBalls} 珠{snapshot.inFunnelBalls > 0 ? `（滚落中 ${snapshot.inFunnelBalls}）` : ''} · 点「开始」 / Enter 开打
            </button>
          </>
        ) : (
          <>
            <span className="guide-step guide-active">
              点/按住 <strong>方形斜坡放珠区</strong> / <strong>+1</strong> / <strong>+5</strong> 或 <kbd>F</kbd> 放珠（落洞自动 +1）
            </span>
            <span className="guide-arrow">→</span>
            <span className="guide-step">
              拍 <strong>「开始」</strong> / <kbd>Enter</kbd>
            </span>
            <span className="guide-arrow">→</span>
            <span className="guide-step">
              拖拉杆 / <kbd>Space</kbd>
            </span>
          </>
        )}
      </div>

      {/* Right-margin sleek glowing vertical force tube */}
      <aside
        className={`d2-rail d2-rail-right ${isReadyToLaunch || snapshot.isPulling ? 'd2-right-ready' : ''}`}
        aria-label="蓄力发射灯条"
        title={isReadyToLaunch ? '按住蓄力，松手发射（也可直接拖 3D 弹簧杆或按空格）' : '放珠并开始后即可拉杆发射'}
        onPointerDown={() => {
          if (isReadyToLaunch) onBeginCharge();
          else if (snapshot.stagedBetBalls > 0) onConfirmStart();
          else onFeedOne();
        }}
        onPointerUp={onReleaseCharge}
        onPointerLeave={onReleaseCharge}
      >
        <div className="d2-light-track">
          <div
            className="d2-light-fill"
            style={{
              height: `${isReadyToLaunch || snapshot.isPulling ? Math.max(8, pullPercent) : 22}%`,
            }}
          />
        </div>
      </aside>
    </>
  );
}
