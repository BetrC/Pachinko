import { MACHINE_CONFIG } from '../config/machineConfig';
import type { MachineSnapshot } from '../core/types';

interface ControlOverlayProps {
  snapshot: MachineSnapshot;
  onFeedOne: () => void;
  onBeginHoldFeed: () => void;
  onEndHoldFeed: () => void;
  onFeedFive: () => void;
  onConfirmStart: () => void;
  onSkipPayout: () => void;
  onCollectPayout: () => void;
  onBuyPack: () => void;
  onBeginCharge: () => void;
  onReleaseCharge: () => void;
}

/**
 * Desktop: ultra-minimal right-margin glowing force light-bar + bottom step-guide pill.
 * Portrait Mobile: ergonomic bottom thumb-zone action dock (+1 hold / +5 / smart Start-Collect-Charge hero button).
 */
export function ControlOverlay({
  snapshot,
  onFeedOne,
  onBeginHoldFeed,
  onEndHoldFeed,
  onFeedFive,
  onConfirmStart,
  onSkipPayout,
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
  const canBuyAnytime = snapshot.cashYen >= MACHINE_CONFIG.packPriceYen;
  const canFeed =
    snapshot.phase !== 'SESSION_OVER' &&
    (snapshot.basketBalls > 0 || hasUncollectedRewards);
  const pullPercent = Math.round(snapshot.pullRatio * 100);
  const currentBetDisplay = snapshot.activeBet > 0 ? snapshot.activeBet : snapshot.stagedBetBalls + snapshot.inFunnelBalls;
  const litMultipliers = snapshot.lanes.filter((l) => l.lit).map((l) => l.multiplier);
  const litLaneCount = litMultipliers.length;
  const maxLitMult = litMultipliers.length > 0 ? Math.max(...litMultipliers) : 12;
  const recentHits = snapshot.stats.recentOutcomes.slice(0, 4);

  return (
    <>
      {/* Desktop Option B — Sleek Translucent Studio Cockpit Side Telemetry Panels (>= 1180px widescreen only) */}
      <aside className="desk-wing desk-wing-left" aria-label="经济与快捷放珠面板">
        <div className="wing-head">
          <span className="wing-brand">PACHINKO 01 · 经济面板</span>
          <span className={`wing-combo ${snapshot.stats.currentCombo >= 2 ? 'wing-combo-hot' : ''}`}>
            ● {snapshot.stats.currentCombo >= 1 ? `连中 ×${snapshot.stats.currentCombo}` : '待机中'}
          </span>
        </div>

        <div className="wing-kpi-grid">
          <div className="wing-kpi">
            <span>已有珠篮</span>
            <strong>{snapshot.basketBalls}</strong>
          </div>
          <div className="wing-kpi wing-kpi-bet">
            <span>本局投珠</span>
            <strong>{currentBetDisplay < 10 ? `0${currentBetDisplay}` : currentBetDisplay}</strong>
          </div>
        </div>

        <div className="wing-sub-row">
          <span>现金余额 <b>¥{snapshot.cashYen}</b></span>
          <span className={snapshot.netProfitYen >= 0 ? 'wing-pos' : 'wing-neg'}>
            盈亏 {snapshot.netProfitYen >= 0 ? '+' : '-'}¥{Math.abs(snapshot.netProfitYen).toFixed(0)}
          </span>
        </div>

        <div className="wing-action-label">快捷放珠 / 购珠</div>
        <div className="wing-btn-grid">
          <button type="button" className="wing-btn" disabled={!canFeed} onClick={onFeedOne}>
            +1 珠
          </button>
          <button type="button" className="wing-btn wing-btn-amber" disabled={!canFeed} onClick={onFeedFive}>
            +5 连投
          </button>
          <button type="button" className="wing-btn wing-btn-green" disabled={!canBuyAnytime} onClick={onBuyPack}>
            ¥{MACHINE_CONFIG.packPriceYen}换{MACHINE_CONFIG.packBallCount}
          </button>
        </div>

        {hasUncollectedRewards && (
          <button type="button" className="wing-collect-cta" onClick={onCollectPayout}>
            ✨ 收取下盘 +{snapshot.payoutTrayBalls} 奖励珠
          </button>
        )}
      </aside>

      <aside className="desk-wing desk-wing-right" aria-label="倍率阶梯与战绩播报">
        <div className="wing-head">
          <span className="wing-brand wing-brand-cyan">倍率阶梯 · 战绩播报</span>
          <span className="wing-rounds">{snapshot.stats.totalRounds} 局</span>
        </div>

        <div className="wing-tier-pill">
          <span>当前亮 {litLaneCount} 道</span>
          <strong>最高 ×{maxLitMult}</strong>
        </div>

        <div className="wing-log-list">
          {recentHits.length === 0 ? (
            <div className="wing-log-empty">放珠并拍「开始」开打，战绩实时记录于此</div>
          ) : (
            recentHits.map((o) => (
              <div key={o.roundId} className="wing-log-row">
                <span>
                  #{o.roundId} 投 {o.bet} 珠 · {o.won ? `落 ×${o.multiplier} 道` : '未中'}
                </span>
                <b className={o.won ? 'wing-pos' : 'wing-miss'}>
                  {o.won ? `+${o.payout} 珠` : `-${o.bet} 珠`}
                </b>
              </div>
            ))
          )}
        </div>

        <div className="wing-foot-meta">
          <span>最高单局 <b>{snapshot.stats.bestSinglePayout} 珠</b></span>
          <span>峰值存珠 <b>{snapshot.stats.peakBasketBalls}</b></span>
        </div>
      </aside>

      {/* Desktop bottom guide pill (hidden on compact portrait mobile where Mobile Dock takes over) */}
      <div
        className={`guide-bar ${snapshot.pendingPayoutBalls > 0 || hasUncollectedRewards ? 'guide-win' : ''}`}
        role="status"
        aria-live="polite"
      >
        {snapshot.pendingPayoutBalls > 0 ? (
          <button type="button" className="guide-buy-inline" onClick={onSkipPayout}>
            🎉 出珠瀑布吐珠中！剩余 {snapshot.pendingPayoutBalls} 颗 · 点击或按 E 立即结完
          </button>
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
              {snapshot.weakShotReturned ? '力度太轻已回退（不扣珠）' : `本局已押 ${snapshot.activeBet} 珠（倍率已锁定，仍可放珠加注）`}
            </span>
            <span className="guide-arrow">→</span>
            <span className="guide-step guide-active">
              拖右下 <strong>3D 弹簧杆</strong> 或 长按 <kbd>Space</kbd> / 右灯条蓄力发射
            </span>
          </>
        ) : snapshot.phase === 'BALL_IN_PLAY' ? (
          <span className="guide-step guide-active">
            ⚡ 钢珠下落中 · 落入亮灯道即可爆珠
            {snapshot.stagedBetBalls > 0 ? `（已预投下局 ${snapshot.stagedBetBalls} 珠）` : '（也可提前放珠预投下局）'}
          </span>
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
              已入洞 {snapshot.stagedBetBalls} 珠
              {snapshot.inFunnelBalls > 0 ? `（滚落中 ${snapshot.inFunnelBalls}）` : ''} · 点「开始」 / Enter 开打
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

      {/* Desktop right-margin sleek glowing vertical force tube */}
      <aside
        className={`d2-rail d2-rail-right ${isReadyToLaunch || snapshot.isPulling ? 'd2-right-ready' : ''}`}
        aria-label="蓄力发射灯条"
        title={isReadyToLaunch ? '按住蓄力，松手发射（也可直接拖 3D 弹簧杆或按空格）' : '放珠并开始后即可拉杆发射'}
        onPointerDown={() => {
          if (isReadyToLaunch) onBeginCharge();
          else if (snapshot.stagedBetBalls > 0 || snapshot.inFunnelBalls > 0) onConfirmStart();
          else onFeedOne();
        }}
        onPointerUp={onReleaseCharge}
        onPointerLeave={onReleaseCharge}
        onPointerCancel={onReleaseCharge}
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

      {/* Portrait Mobile ergonomic bottom thumb-zone action dock */}
      <section className="mobile-dock" aria-label="移动端操作台">
        <div className="mobile-status-strip">
          {snapshot.pendingPayoutBalls > 0 ? (
            <span className="m-status-win">🎉 出珠瀑布中 · 剩余 {snapshot.pendingPayoutBalls} 颗</span>
          ) : snapshot.pendingPayoutBalls > 0 ? (
            <button
              type="button"
              className="m-btn m-btn-hero m-btn-collect"
              onClick={onSkipPayout}
            >
              <strong className="m-hero-label">⚡ 立即结完 (+{snapshot.pendingPayoutBalls})</strong>
              <span className="m-hero-sub">跳过出珠动画，直接落盘结算</span>
            </button>
          ) : hasUncollectedRewards ? (
            <span className="m-status-win">✨ 下盘有 +{snapshot.payoutTrayBalls} 颗奖励珠 · 点右侧收珠</span>
          ) : snapshot.phase === 'BET_SPINNING' ? (
            <span>✨ 跑马灯亮灯选道中...</span>
          ) : isReadyToLaunch ? (
            <span className="m-status-hot">
              {snapshot.weakShotReturned ? '力度偏轻已回退 · 请重新蓄力' : `已押 ${snapshot.activeBet} 珠 · 长按右侧按钮蓄力发射`}
            </span>
          ) : snapshot.phase === 'BALL_IN_PLAY' ? (
            <span>⚡ 钢珠下落中 · 落入亮灯道爆珠</span>
          ) : (
            <span>
              左篮 <strong>{snapshot.basketBalls}</strong> 珠 · 本局已投{' '}
              <strong>{snapshot.stagedBetBalls + snapshot.inFunnelBalls}</strong> 珠 · 现金 ¥{snapshot.cashYen}
            </span>
          )}
        </div>

        <div className="mobile-btn-row">
          <button
            type="button"
            className="m-btn m-btn-feed"
            disabled={!canFeed}
            onPointerDown={(e) => {
              e.preventDefault();
              onBeginHoldFeed();
            }}
            onPointerUp={onEndHoldFeed}
            onPointerLeave={onEndHoldFeed}
            onPointerCancel={onEndHoldFeed}
          >
            <strong>+1</strong>
            <span>按住连放</span>
          </button>

          <button
            type="button"
            className="m-btn m-btn-feed5"
            disabled={!canFeed}
            onClick={onFeedFive}
          >
            <strong>+5</strong>
            <span>连投</span>
          </button>

          {isReadyToLaunch || snapshot.isPulling ? (
            <button
              type="button"
              className={`m-btn m-btn-hero m-btn-charge ${snapshot.isPulling ? 'm-charging' : ''}`}
              onPointerDown={(e) => {
                e.preventDefault();
                onBeginCharge();
              }}
              onPointerUp={onReleaseCharge}
              onPointerLeave={onReleaseCharge}
              onPointerCancel={onReleaseCharge}
            >
              <span
                className="m-charge-fill"
                style={{ width: `${snapshot.isPulling ? Math.max(10, pullPercent) : 0}%` }}
              />
              <strong className="m-hero-label">
                {snapshot.isPulling ? `蓄力 ${pullPercent}% · 松手发射` : '按住蓄力发射'}
              </strong>
              <span className="m-hero-sub">也可直接向下拖 3D 弹簧杆</span>
            </button>
          ) : snapshot.pendingPayoutBalls > 0 ? (
            <button
              type="button"
              className="m-btn m-btn-hero m-btn-collect"
              onClick={onSkipPayout}
            >
              <strong className="m-hero-label">⚡ 立即结完 (+{snapshot.pendingPayoutBalls})</strong>
              <span className="m-hero-sub">跳过出珠动画，直接落盘结算</span>
            </button>
          ) : hasUncollectedRewards ? (
            <button
              type="button"
              className="m-btn m-btn-hero m-btn-collect"
              onClick={onCollectPayout}
            >
              <strong className="m-hero-label">收珠入篮 +{snapshot.payoutTrayBalls}</strong>
              <span className="m-hero-sub">点击掬进左侧已有珠篮</span>
            </button>
          ) : canBuyPack ? (
            <button
              type="button"
              className="m-btn m-btn-hero m-btn-collect"
              onClick={onBuyPack}
            >
              <strong className="m-hero-label">¥{MACHINE_CONFIG.packPriceYen} 购 {MACHINE_CONFIG.packBallCount} 珠</strong>
              <span className="m-hero-sub">左篮已空 · 兑换新钢珠</span>
            </button>
          ) : (
            <button
              type="button"
              className={`m-btn m-btn-hero m-btn-start ${
                snapshot.stagedBetBalls + snapshot.inFunnelBalls > 0 ? 'm-btn-ready' : ''
              }`}
              disabled={!isWaiting || (snapshot.basketBalls === 0 && snapshot.stagedBetBalls + snapshot.inFunnelBalls === 0)}
              onClick={onConfirmStart}
            >
              <strong className="m-hero-label">
                {snapshot.phase === 'BALL_IN_PLAY'
                  ? '钢珠下落中...'
                  : snapshot.pendingPayoutBalls > 0
                    ? `爆珠中 +${snapshot.pendingPayoutBalls}`
                    : snapshot.phase === 'BET_SPINNING'
                      ? '选道中...'
                      : '开始 PLAY'}
              </strong>
              <span className="m-hero-sub">
                {snapshot.stagedBetBalls + snapshot.inFunnelBalls > 0
                  ? `锁注 ${snapshot.stagedBetBalls + snapshot.inFunnelBalls} 珠亮灯开打`
                  : '点左键先放珠，或直接 1 珠开打'}
              </span>
            </button>
          )}
        </div>
      </section>
    </>
  );
}
