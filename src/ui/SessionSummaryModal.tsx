import { PRIZE_MILESTONES } from '../config/machineConfig';
import type { MachineSnapshot } from '../core/types';

interface SessionSummaryModalProps {
  snapshot: MachineSnapshot;
  isBankrupt: boolean;
  onStartNewDay: () => void;
  onClose?: () => void;
}

function getArcadeVerdict(dailyScore: number, bestCombo: number): string {
  if (dailyScore >= 500) return '🔥 绝对的天选之子！今日得分遥遥领先好友榜！';
  if (dailyScore >= 150) return '🎉 手感火热！出珠如瀑布，弹珠卡拿到手软！';
  if (bestCombo >= 3) return '✨ 打出精彩连中名场面，控杆技术颇有大师风范！';
  return '🎮 欢乐弹珠球重在解压！记好弹簧手感，明天再领 200 珠继续冲榜！';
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

  return (
    <div className="modal-backdrop">
      <div className="receipt-card" role="dialog" aria-modal="true" aria-label="欢乐弹珠球战绩单">
        <div className="receipt-header">
          <div className="receipt-stamp">{isBankrupt ? '珠数不足' : '战绩汇总'}</div>
          <h2>🏆 欢乐弹珠球 · 今日战绩</h2>
          <p className="receipt-sub">每日免费 200 珠 · 单次获珠 ≥25 出 1 张弹珠卡</p>
        </div>

        <div className="receipt-divider" />

        <div className="receipt-rows">
          <div className="r-row">
            <span>当前持有弹珠</span>
            <strong>{snapshot.basketBalls + snapshot.payoutTrayBalls + snapshot.stagedBetBalls} 珠</strong>
          </div>
          <div className="r-row">
            <span>永久弹珠卡</span>
            <strong>🃏 {snapshot.cards} 张（累计获得 {stats.totalCardsEarned} 张）</strong>
          </div>
          <div className="r-row r-profit profit-pos">
            <span>今日得分 / 历史总分</span>
            <strong>{snapshot.dailyScore} / {snapshot.totalScore}</strong>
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

        <p className="receipt-verdict">{getArcadeVerdict(snapshot.dailyScore, stats.bestCombo)}</p>

        <div className="receipt-actions">
          <button type="button" className="primary-cta cta-bet" onClick={onStartNewDay}>
            🌅 重置并领取 200 弹珠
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
