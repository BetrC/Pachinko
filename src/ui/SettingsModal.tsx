import { BALL_MATERIALS, BET_LADDER_TIERS, MACHINE_CONFIG, type BallMaterialKind } from '../config/machineConfig';
import type { MachineSnapshot } from '../core/types';

interface SettingsModalProps {
  snapshot: MachineSnapshot;
  onClose: () => void;
  onSetMaterial: (kind: BallMaterialKind) => void;
  onSetTiltDeg: (deg: number) => void;
  onSetGlassOpacity: (opacity: number) => void;
  onSetDramaticSlowMo: (enabled: boolean) => void;
  onSetAutoContinue: (enabled: boolean) => void;
  onSetVolume: (vol: number) => void;
}

const BRACKET_LABELS = ['1–2 珠', '3–4 珠', '5–7 珠', '8–11 珠', '12–19 珠', '20+ 珠 MAX'];

export function SettingsModal({
  snapshot,
  onClose,
  onSetMaterial,
  onSetTiltDeg,
  onSetGlassOpacity,
  onSetDramaticSlowMo,
  onSetAutoContinue,
  onSetVolume,
}: SettingsModalProps) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="settings-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="settings-head">
          <h3>⚙️ 机台仿真设置与倍率阶梯</h3>
          <button type="button" className="close-x" onClick={onClose}>✕</button>
        </div>

        <div className="setting-block">
          <label className="setting-title">弹珠材质与声学模型</label>
          <div className="material-cards">
            {(['steel', 'ceramic'] as const).map((kind) => {
              const spec = BALL_MATERIALS[kind];
              return (
                <button
                  key={kind}
                  type="button"
                  className={`mat-card ${snapshot.material === kind ? 'mat-active' : ''}`}
                  onClick={() => onSetMaterial(kind)}
                >
                  <strong>{kind === 'steel' ? '⚙️ 亮面金属钢珠' : '⚪ 照片同款白珠'}</strong>
                  <span>{kind === 'steel' ? '镜面金属反光 · 清脆叮当钢钉音' : '温润瓷珠质感 · 轻快圆润敲击音'}</span>
                  <small>弹性 {spec.restitution} · 比重 {spec.density}</small>
                </button>
              );
            })}
          </div>
        </div>

        <div className="setting-block">
          <div className="slider-row">
            <label>台面倾角（影响滚动速度）</label>
            <strong>{snapshot.tiltDeg.toFixed(0)}°</strong>
          </div>
          <input
            type="range"
            min={MACHINE_CONFIG.minTiltDeg}
            max={MACHINE_CONFIG.maxTiltDeg}
            step={1}
            value={snapshot.tiltDeg}
            onChange={(e) => onSetTiltDeg(Number(e.target.value))}
          />
          <div className="slider-hints">
            <span>8° 慢滚悬念</span>
            <span>11° 商场标准</span>
            <span>15° 疾速爽打</span>
          </div>
        </div>

        <div className="setting-block">
          <div className="slider-row">
            <label>亚克力顶盖反光</label>
            <strong>{Math.round((snapshot.glassOpacity / 0.3) * 100)}%</strong>
          </div>
          <input
            type="range"
            min={0}
            max={0.28}
            step={0.02}
            value={snapshot.glassOpacity}
            onChange={(e) => onSetGlassOpacity(Number(e.target.value))}
          />
        </div>

        <div className="setting-block">
          <div className="slider-row">
            <label>音效音量</label>
            <strong>{Math.round(snapshot.volume * 100)}%</strong>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={snapshot.volume}
            onChange={(e) => onSetVolume(Number(e.target.value))}
          />
        </div>

        <div className="setting-block inline-switch">
          <div>
            <strong>高倍隔板尖心跳慢镜</strong>
            <p>珠子贴近金道/彩虹道隔板尖时触发 0.35s 微慢动作聚焦</p>
          </div>
          <input
            type="checkbox"
            checked={snapshot.dramaticSlowMo}
            onChange={(e) => onSetDramaticSlowMo(e.target.checked)}
          />
        </div>

        <div className="setting-block inline-switch">
          <div>
            <strong>自动续玩</strong>
            <p>每局结算后自动收珠并按上局珠数继续放珠开打</p>
          </div>
          <input
            type="checkbox"
            checked={snapshot.autoContinue}
            onChange={(e) => onSetAutoContinue(e.target.checked)}
          />
        </div>

        <div className="setting-block">
          <label className="setting-title">无限放珠阶梯与亮灯倍率表（公开透明）</label>
          <table className="odds-table">
            <thead>
              <tr>
                <th>单局放珠</th>
                <th>亮灯道数</th>
                <th>常规倍率</th>
                <th>彩虹 ×12</th>
              </tr>
            </thead>
            <tbody>
              {BET_LADDER_TIERS.map((t, idx) => {
                const mults = t.multiplierPool.map((m) => `×${m.multiplier}`).join(' / ');
                return (
                  <tr key={t.ladderLevel}>
                    <td>{BRACKET_LABELS[idx]}</td>
                    <td>{t.litLaneCount} / 11 道</td>
                    <td>{mults}</td>
                    <td>{(t.rainbowChance * 100).toFixed(1)}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
