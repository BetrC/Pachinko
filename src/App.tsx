import { useEffect, useRef, useState } from 'react';
import type { MachineSnapshot } from './core/types';
import { SimulatorEngine } from './engine/simulatorEngine';
import { ControlOverlay } from './ui/ControlOverlay';
import { SessionSummaryModal } from './ui/SessionSummaryModal';
import { SettingsModal } from './ui/SettingsModal';
import { TopStatusBar } from './ui/TopStatusBar';
import './App.css';

export function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SimulatorEngine | null>(null);

  const [snapshot, setSnapshot] = useState<MachineSnapshot | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [manualReceiptOpen, setManualReceiptOpen] = useState(false);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const engine = new SimulatorEngine(el, (nextSnap) => {
      setSnapshot(nextSnap);
    });
    engineRef.current = engine;
    void engine.start();

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const engine = engineRef.current;
  const showReceipt = Boolean(snapshot && (snapshot.phase === 'SESSION_OVER' || manualReceiptOpen));

  return (
    <div className="app-shell">
      <div ref={mountRef} className="canvas-stage" />

      {!snapshot && (
        <div className="loading-veil" aria-label="PACHINKO 01">
          <div className="loading-card">
            <div className="boot-emblem" aria-hidden="true">
              <span className="boot-ring" />
              <span className="boot-core" />
            </div>
            <div className="boot-wordmark">
              <strong>PACHINKO</strong>
              <span>01</span>
            </div>
            <div className="boot-bar">
              <div className="boot-bar-fill" />
            </div>
            <p className="boot-sub">STANDBY · 机台就绪中</p>
          </div>
        </div>
      )}

      {snapshot && engine && (
        <>
          <TopStatusBar
            snapshot={snapshot}
            onToggleMaterial={() =>
              engine.setMaterial(snapshot.material === 'steel' ? 'ceramic' : 'steel')
            }
            onToggleCamera={() =>
              engine.setCameraMode(snapshot.cameraMode === 'seated' ? 'topdown' : 'seated')
            }
            onToggleMute={() => engine.setMuted(!snapshot.muted)}
            onClaimDailyFree={() => engine.claimDailyFreeBalls()}
            onExchangeCard={() => engine.exchangeCardForBalls(1)}
            onOpenSettings={() => setSettingsOpen(true)}
            onEndSession={() => setManualReceiptOpen(true)}
          />

          <ControlOverlay
            snapshot={snapshot}
            onFeedOne={() => engine.feedOneBall()}
            onBeginHoldFeed={() => engine.beginHoldFeed()}
            onEndHoldFeed={() => engine.endHoldFeed()}
            onFeedFive={() => engine.feedBatchBalls(5)}
            onConfirmStart={() => engine.confirmStartRound()}
            onSkipPayout={() => engine.skipPendingPayout()}
            onCollectPayout={() => engine.collectPayoutTray()}
            onClaimDailyFree={() => engine.claimDailyFreeBalls()}
            onExchangeCard={() => engine.exchangeCardForBalls(1)}
            onBeginCharge={() => engine.beginButtonCharge()}
            onReleaseCharge={() => engine.releaseButtonCharge()}
          />

          {settingsOpen && (
            <SettingsModal
              snapshot={snapshot}
              onClose={() => setSettingsOpen(false)}
              onSetMaterial={(k) => engine.setMaterial(k)}
              onSetTiltDeg={(d) => engine.setTiltDeg(d)}
              onSetGlassOpacity={(o) => engine.setGlassOpacity(o)}
              onSetDramaticSlowMo={(v) => engine.setDramaticSlowMo(v)}
              onSetAutoContinue={(v) => engine.setAutoContinue(v)}
              onSetVolume={(v) => engine.setVolume(v)}
            />
          )}

          {showReceipt && (
            <SessionSummaryModal
              snapshot={snapshot}
              isBankrupt={snapshot.phase === 'SESSION_OVER'}
              onStartNewDay={() => {
                setManualReceiptOpen(false);
                engine.startNewDaySession();
              }}
              onClose={
                snapshot.phase === 'SESSION_OVER'
                  ? undefined
                  : () => setManualReceiptOpen(false)
              }
            />
          )}
        </>
      )}
    </div>
  );
}

export default App;
