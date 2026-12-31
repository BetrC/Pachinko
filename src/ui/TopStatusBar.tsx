import { useState } from 'react';
import { MACHINE_CONFIG } from '../config/machineConfig';
import type { MachineSnapshot } from '../core/types';

interface TopStatusBarProps {
  snapshot: MachineSnapshot;
  onToggleMaterial: () => void;
  onToggleCamera: () => void;
  onToggleMute: () => void;
  onBuyPack: () => void;
  onCheatAddBalls: () => void;
  onOpenSettings: () => void;
  onEndSession: () => void;
}

/**
 * Scheme-1 ultra-minimal left-margin translucent pill:
 * Material toggle, camera angle, audio mute, 6-tier ladder pips,
 * ¥20 pack purchase, dedicated +25 Cheat Dispenser button, receipt, settings & help.
 */
export function TopStatusBar({
  snapshot,
  onToggleMaterial,
  onToggleCamera,
  onToggleMute,
  onBuyPack,
  onCheatAddBalls,
  onOpenSettings,
  onEndSession,
}: TopStatusBarProps) {
  const [helpOpen, setHelpOpen] = useState(false);

  const canBuyPack =
    snapshot.cashYen >= MACHINE_CONFIG.packPriceYen &&
    (snapshot.phase === 'IDLE' || snapshot.phase === 'ROUND_MISS');
  const lowBalls = snapshot.basketBalls === 0 && snapshot.payoutTrayBalls === 0 && canBuyPack;

  return (
    <>
      <aside className="d2-rail d2-rail-left" aria-label="机台快捷控制">
        <button
          type="button"
          className="d2-icon-btn"
          onClick={onToggleMaterial}
          title={snapshot.material === 'steel' ? '亮面钢珠（点击切换白珠）' : '经典白珠（点击切换钢珠）'}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="12" cy="12" r="8" />
            {snapshot.material === 'steel' && <path d="M9 8.5a4.5 4.5 0 0 1 6 0" strokeLinecap="round" />}
          </svg>
        </button>

        <button
          type="button"
          className="d2-icon-btn"
          onClick={onToggleCamera}
          title={snapshot.cameraMode === 'seated' ? '第一人称视角（点击切换高俯视）' : '高俯视视角（点击切换第一人称）'}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
            <rect x="4" y="6" width="16" height="12" rx="2.5" />
            <circle cx="12" cy="12" r="2.8" />
          </svg>
        </button>

        <button
          type="button"
          className="d2-icon-btn"
          onClick={onToggleMute}
          title={snapshot.muted ? '取消静音' : '静音'}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M11 6L6.5 9.5H4v5h2.5L11 18V6z" strokeLinejoin="round" />
            {snapshot.muted ? (
              <path d="M15.5 9.5l4 5m0-5l-4 5" strokeLinecap="round" />
            ) : (
              <path d="M15.5 9a4.5 4.5 0 0 1 0 6m2.5-8.5a8 8 0 0 1 0 11" strokeLinecap="round" />
            )}
          </svg>
        </button>

        {/* 6-tier Multiplier Ladder progress pips */}
        <div className="d2-dot-stack" aria-hidden="true" title="当前放珠倍率阶梯">
          {[0, 1, 2, 3, 4, 5].map((lvl) => (
            <span key={lvl} className={`d2-dot ${lvl <= snapshot.ladderLevel ? 'd2-dot-on' : ''}`} />
          ))}
        </div>

        <button
          type="button"
          className={`d2-icon-btn ${lowBalls ? 'd2-icon-pulse' : ''}`}
          disabled={!canBuyPack}
          onClick={onBuyPack}
          title={`¥${MACHINE_CONFIG.packPriceYen} 购买 ${MACHINE_CONFIG.packBallCount} 颗珠放入左篮`}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="12" cy="12" r="8" />
            <path d="M12 8v8m-3-5h6m-6 2.5h6" strokeLinecap="round" />
          </svg>
        </button>

        {/* Dedicated +25 Cheat Button -> cascades 25 steel balls straight into the lower payout zone! */}
        <button
          type="button"
          className="d2-icon-btn d2-cheat-btn"
          onClick={onCheatAddBalls}
          title="作弊按键：出珠区直接狂吐 +25 颗钢珠（快捷键 C）"
        >
          +25
        </button>

        <button type="button" className="d2-icon-btn" onClick={onEndSession} title="今日结算小票">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M6 4h12v16l-2-1.5L14 20l-2-1.5L10 20l-2-1.5L6 20V4z" strokeLinejoin="round" />
            <path d="M9 9h6M9 13h4" strokeLinecap="round" />
          </svg>
        </button>

        <button type="button" className="d2-icon-btn" onClick={onOpenSettings} title="机台设置与概率">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M5 7h14M5 12h14M5 17h14" strokeLinecap="round" />
            <circle cx="9" cy="7" r="1.6" fill="currentColor" />
            <circle cx="15" cy="12" r="1.6" fill="currentColor" />
            <circle cx="11" cy="17" r="1.6" fill="currentColor" />
          </svg>
        </button>

        <button
          type="button"
          className={`d2-icon-btn ${helpOpen ? 'd2-icon-active' : ''}`}
          onClick={() => setHelpOpen((v) => !v)}
          title="操作说明与快捷键"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9">
            <circle cx="12" cy="12" r="8.5" />
            <path d="M9.6 9.5a2.5 2.5 0 0 1 4.8.8c0 1.6-2.4 2-2.4 3.4" strokeLinecap="round" />
            <circle cx="12" cy="16.8" r="0.8" fill="currentColor" />
          </svg>
        </button>
      </aside>

      {helpOpen && (
        <div className="help-popover" role="region" aria-label="操作说明">
          <div className="help-head">
            <strong>操作指南 · PACHINKO V2</strong>
            <button type="button" className="help-close" onClick={() => setHelpOpen(false)}>✕</button>
          </div>
          <ul className="help-list">
            <li>
              点击/长按 <strong>方形斜坡放珠区</strong> / <strong>+1</strong> / <strong>+5</strong> / <kbd>F</kbd>
              <span>左手抛珠入斜坡斗，钢珠真实碰撞滚进洞口瞬间自动 +1（无上限）</span>
            </li>
            <li>
              点击发光 <strong>「开始 PLAY」</strong> 大圆钮 / <kbd>Enter</kbd>
              <span>右手拍键锁注，触发底部 11 条拉丝道跑马灯选道</span>
            </li>
            <li>
              拖拽右下 <strong>3D 弹簧杆</strong> / 长按 <kbd>Space</kbd> / 右侧灯条
              <span>右手握杆后拉蓄力并松手弹射（轻拉滚回不扣珠）</span>
            </li>
            <li>
              点击下方外凸 <strong>独立出珠盘</strong> / <kbd>E</kbd>
              <span>双手掬起盘中奖励钢珠倒入左侧已有珠篮（直接放下一局珠也会顺手自动收）</span>
            </li>
            <li>
              左侧 <kbd>+25</kbd> 按钮 / <kbd>C</kbd>
              <span>作弊键：出珠口立刻狂吐 +25 颗钢珠到下方独立出珠盘</span>
            </li>
          </ul>
        </div>
      )}
    </>
  );
}
