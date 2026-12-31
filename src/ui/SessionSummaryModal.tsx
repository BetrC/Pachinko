import { MACHINE_CONFIG, PRIZE_MILESTONES } from '../config/machineConfig';
import type { MachineSnapshot } from '../core/types';

interface SessionSummaryModalProps {
  snapshot: MachineSnapshot;
  isBankrupt: boolean;
  onStartNewDay: () => void;
  onClose?: () => void;
}

function getArcadeVerdict(profitYen: number, bestCombo: number): string {
  if (profitYen >= 80) return '🔥 弹珠店老板已连夜报警！今晚绝对的天选之子！';
  if (profitYen >= 20) return '🎉 手感火热！净赚一笔，够请朋友喝两杯奶茶！';
  if (profitYen >= 0) return '😊 稳中带赚，全身而退，控杆技术颇有大师风范！';
  if (bestCombo >= 3) return '✨ 虽然没回本，但打出过连中名场面，值回票价！';
  return '🎮 电玩城重在解压！记好弹簧手感，明天带 ¥100 再来翻盘！';
}

export function SessionSummaryModal({
  snapshot,
  isBankrupt,
  onStartNewDay,
  onClose,
}: SessionSummaryModalProps) {
  const { stats } = snapshot;
  const winRate =
    stats.totalRounds > 0 ? ((stats.totalWins / stats.totalRounds) * 100).toFixed(1) : '0.0';
  const profit = snapshot.netProfitYen;

  return (
    <div className="modal-backdrop">
      <div className="receipt-card" role="dialog" aria-modal="true" aria-label="今日电玩城结算单">
        <div className="receipt-header">
          <div className="receipt-stamp">{isBankrupt ? '本场珠尽' : '离场结算'}</div>
          <h2>🧾 好运连连 · 今日结算单</h2>
          <p className="receipt-sub">商场实体打弹珠机 · 模拟账本</p>
        </div>

        <div className="receipt-divider" />

        <div className="receipt-rows">
          <div className="r-row">
            <span>进场携带零花钱</span>
            <strong>¥{MACHINE_CONFIG.startingCashYen.toFixed(1)}</strong>
          </div>
          <div className="r-row">
            <span>累计购珠花费（{stats.packsBought} 篮）</span>
            <strong>¥{stats.cashSpentYen.toFixed(1)}</strong>
          </div>
          <div className="r-row">
            <span>当前剩余现金 / 总持珠</span>
            <strong>¥{snapshot.cashYen} / {snapshot.basketBalls + snapshot.payoutTrayBalls + snapshot.stagedBetBalls} 珠</strong>
          </div>
          <div className={`r-row r-profit ${profit >= 0 ? 'profit-pos' : 'profit-neg'}`}>
            <span>今日净盈亏（含珠折算）</span>
            <strong>{profit >= 0 ? `+¥${profit.toFixed(1)}` : `-¥${Math.abs(profit).toFixed(1)}`}</strong>
          </div>
        </div>

        <div className="receipt-divider" />

        <div className="receipt-grid">
          <div className="rg-cell">
            <span>总游玩局数</span>
            <strong>{stats.totalRounds} 局</strong>
          </div>
          <div className="rg-cell">
            <span>中奖胜率</span>
            <strong>{winRate}%</strong>
          </div>
          <div className="rg-cell">
            <span>最高连中</span>
            <strong>{stats.bestCombo} 连</strong>
          </div>
          <div className="rg-cell">
            <span>单次最高爆珠</span>
            <strong>+{stats.bestSinglePayout} 珠</strong>
          </div>
        </div>

        <div className="receipt-prizes">
          <div className="rp-title">今日战利品成就（峰值持珠：{stats.peakBasketBalls} 珠）</div>
          <div className="rp-list">
            {PRIZE_MILESTONES.map((m) => {
              const unlocked = stats.unlockedPrizeIds.includes(m.id);
              return (
                <div key={m.id} className={`rp-item ${unlocked ? 'rp-unlocked' : 'rp-locked'}`}>
                  <span className="rp-icon">{m.icon}</span>
                  <span>{m.name}</span>
                </div>
              );
            })}
          </div>
        </div>

        <p className="receipt-verdict">{getArcadeVerdict(profit, stats.bestCombo)}</p>

        <div className="receipt-actions">
          <button type="button" className="primary-cta cta-bet" onClick={onStartNewDay}>
            🌅 新的一天（重新带 ¥100 进场）
          </button>
          {!isBankrupt && onClose && (
            <button type="button" className="secondary-btn" onClick={onClose}>
              继续游玩本场
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
