import { doc } from '../model/doc';
import { factoryInputs, factoryResult, simOptions, type SimResult } from '../game/calc';
import { LiveSim } from '../game/live';
import { useUI } from './ui';

export const LIVE_SPEEDS = [1, 5, 20, 60, 300];
/** Rechenzeit je Bild; reicht sie nicht, läuft die Simulation langsamer statt die Oberfläche auszubremsen */
const FRAME_MS = 12;
/** So oft (ms) werden Durchsatz, Auslastung und Zustände für die Anzeige neu ausgewertet */
const SNAP_MS = 250;

/**
 * Laufende Simulation der geöffneten Fabrik. Nur in diesem Browser, nicht im gemeinsamen Dokument. Die Zeichenfläche
 * ruft frame() je Bild auf, dadurch ruht die Simulation von selbst, solange der Plan nicht zu sehen ist.
 */
class LiveRun {
  sim: LiveSim | null = null;
  snap: SimResult | null = null;
  /** Tatsächlich erreichte Geschwindigkeit (gleitendes Mittel) */
  actual = 0;
  private basis: SimResult | null = null;
  private measured = 0;
  private last = 0;
  private snapAt = 0;

  start() {
    const { factoryId } = useUI.getState();
    if (!factoryId) return;
    this.sim = null; this.basis = null; this.last = 0; this.measured = 0;
    this.build(factoryId);
    useUI.getState().set({ live: 'run', planMode: 'detail', view: 'plan' });
  }

  stop() {
    this.sim = null; this.snap = null; this.basis = null;
    useUI.getState().set({ live: 'off' });
  }

  /** Plan geändert: mit dem neuen Plan weiterlaufen, Teile und Puffer bleiben erhalten. */
  private build(factoryId: string) {
    const basis = factoryResult(doc, factoryId);
    if (this.sim && this.basis === basis) return;
    const inp = factoryInputs(doc, factoryId);
    this.sim = new LiveSim(inp.nodes, doc.edges(factoryId), { ...simOptions(doc), stations: inp.stations }, this.sim || undefined);
    this.basis = basis;
    this.snap = this.sim.snapshot();
  }

  frame(factoryId: string): LiveSim | null {
    const { live, liveSpeed } = useUI.getState();
    if (live === 'off') return null;
    this.build(factoryId);
    const sim = this.sim!, now = performance.now();
    if (live === 'run' && this.last) {
      // Nach einer Pause (anderer Reiter, Ruckler) nicht die ganze Zeit nachholen
      const real = Math.min(0.1, (now - this.last) / 1000);
      const done = sim.run(real * liveSpeed, FRAME_MS);
      // Nach Start oder Umschalten vom gewählten Tempo aus messen
      if (this.measured !== liveSpeed) { this.measured = liveSpeed; this.actual = liveSpeed; }
      if (real > 0) this.actual += (done / real - this.actual) * 0.1;
    }
    this.last = live === 'run' ? now : 0;
    if (now - this.snapAt > SNAP_MS && live === 'run') { this.snapAt = now; this.snap = sim.snapshot(); }
    return sim;
  }
}

export const liveRun = new LiveRun();

// Andere Fabrik oder Welt geöffnet: Simulation beenden
useUI.subscribe((s, p) => { if (s.live !== 'off' && (s.factoryId !== p.factoryId || s.world !== p.world)) liveRun.stop(); });
