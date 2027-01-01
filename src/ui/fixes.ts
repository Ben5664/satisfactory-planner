import { doc } from '../model/doc';
import { uid, type EdgeEntity, type FactoryEntity, type NodeEntity } from '../model/types';
import { useUI } from '../state/ui';
import { factoryResult } from '../game/calc';
import type { Issue } from '../game/sim';
import { BELTS, PIPES, CRAFTABLE_ITEMS, RESOURCES, BUILDINGS, RECIPES, maxBelt, maxPipe, fmt, itemName, recipeName, recipeUnlocked, isFluid, extractRate, unlockSet } from '../game/data';
import { worldMilestones } from '../game/progress';
import { tierFor } from '../game/layout';
import { ports, portPos, portItem, isLogistic } from '../game/geometry';
import { valveLimit, VALVE_MAX } from '../game/valve';
import { getLang } from '../game/data';
import { dockPosition, targetStation } from './trainActions';

/** Ein Lösungsvorschlag zu einem Problem – mit Knopf, wenn er sich direkt umsetzen lässt. */
export interface Fix { text: string; label?: string; apply?: () => void }

const de = () => getLang() === 'de';
const L = (d: string, e: string) => (de() ? d : e);
const pct = (c: number) => `${fmt(c * 100, 2)} %`;
const roundClock = (c: number) => Math.max(0.01, Math.min(2.5, Math.floor(c * 1e6) / 1e6));

function tierCaps(fluid: boolean) {
  const ms = worldMilestones(doc);
  return { caps: fluid ? PIPES : BELTS, max: fluid ? maxPipe(ms) : maxBelt(ms), name: fluid ? L('Rohr', 'Pipe') : L('Band', 'Belt') };
}

/** Band/Rohr auf die Stufe bringen, die `need` schafft. */
function upgradeFix(edgeId: string, need: number): Fix | null {
  const e = doc.get<EdgeEntity>(edgeId);
  if (!e) return null;
  const sim = factoryResult(doc, e.factoryId).edges.get(edgeId);
  const fluid = !!sim?.fluid;
  const { caps, max, name } = tierCaps(fluid);
  const cur = e.tier || 1;
  const t = Math.max(cur + 1, tierFor(need, fluid, max));
  if (t <= max && caps[t - 1] >= need - 1e-6) {
    return {
      text: L(`${name} auf Mk.${t} aufrüsten (${fmt(caps[t - 1])}/min statt ${fmt(caps[cur - 1])}/min).`, `Upgrade ${name.toLowerCase()} to Mk.${t} (${fmt(caps[t - 1])}/min instead of ${fmt(caps[cur - 1])}/min).`),
      label: `Mk.${t}`,
      apply: () => doc.patch<EdgeEntity>(edgeId, { tier: t }),
    };
  }
  return { text: L(`Auch ${name} Mk.${max} schafft keine ${fmt(need)}/min: Menge mit einem Splitter auf zwei Stränge aufteilen.`, `Even ${name.toLowerCase()} Mk.${max} can't carry ${fmt(need)}/min: split the flow onto two lines with a splitter.`) };
}

function clockFix(n: NodeEntity, factor: number, why: string): Fix | null {
  if (!(factor > 0) || factor >= 0.999) return null;
  const c = roundClock((n.clock ?? 1) * factor);
  return { text: L(`Taktrate auf ${pct(c)} senken – ${why}. Spart Strom, das Gebäude läuft dann ohne Stau.`, `Lower clock to ${pct(c)} – ${why}. Saves power and the building runs without backing up.`), label: pct(c), apply: () => doc.patch<NodeEntity>(n.id, { clock: c }) };
}

function plannerFix(item: string, rate: number): Fix | null {
  if (!CRAFTABLE_ITEMS.includes(item) || rate <= 1e-6) return null;
  return {
    text: L(`${fmt(rate)}/min ${itemName(item)} zusätzlich herstellen – der Planer baut dir die Linie.`, `Produce ${fmt(rate)}/min more ${itemName(item)} – the planner builds the line for you.`),
    label: L('Im Planer', 'Planner'),
    apply: () => useUI.getState().set({ plannerOpen: true, plannerPreset: { item, rate: Math.ceil(rate * 100) / 100 }, plannerAt: undefined }),
  };
}

/** Lieferanten eines Items stromaufwärts (über Splitter, Merger, Lager hinweg). */
function upstream(factoryId: string, nodeId: string, item: string): NodeEntity[] {
  const nodes = doc.nodes(factoryId);
  const into = new Map<string, EdgeEntity[]>();
  for (const e of doc.edges(factoryId).values()) (into.get(e.to) || into.set(e.to, []).get(e.to)!).push(e);
  const out: NodeEntity[] = [];
  const seen = new Set<string>([nodeId]);
  const q = [nodeId];
  while (q.length && out.length < 6) {
    const id = q.shift()!;
    for (const e of into.get(id) || []) {
      if (seen.has(e.from)) continue;
      seen.add(e.from);
      const m = nodes.get(e.from);
      if (!m) continue;
      if (isLogistic(m)) q.push(m.id);
      else if ((m.kind === 'source' || m.kind === 'extractor') && m.item === item) out.push(m);
      else if (m.kind === 'machine' && portItem(m, e.fp ?? 0, true) === item) out.push(m);
    }
  }
  return out;
}

/** Gedrosseltes Ventil auf dem Weg zum (up) bzw. vom Gebäude, das gerade weniger durchlässt, als fließen könnte: weiter öffnen. */
function valveFix(factoryId: string, nodeId: string, item: string, up: boolean): Fix | null {
  const nodes = doc.nodes(factoryId);
  const sim = factoryResult(doc, factoryId).edges;
  // Verbindungen in tatsächlicher Fließrichtung
  const next = new Map<string, { to: string; id: string }[]>(), prev = new Map<string, { to: string; id: string }[]>();
  const add = (m: typeof next, k: string, v: { to: string; id: string }) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
  for (const e of doc.edges(factoryId).values()) {
    const s = sim.get(e.id);
    if (!s?.fluid) continue;
    const [a, b] = s.rev ? [e.to, e.from] : [e.from, e.to];
    add(next, a, { to: b, id: e.id }); add(prev, b, { to: a, id: e.id });
  }
  const seen = new Set([nodeId]);
  const q = [nodeId];
  while (q.length) {
    for (const { to } of (up ? prev : next).get(q.shift()!) || []) {
      const m = nodes.get(to);
      if (seen.has(to) || !m || !isLogistic(m)) continue;
      seen.add(to); q.push(to);
      if (m.kind !== 'valve') continue;
      const lim = valveLimit(m);
      const offered = (prev.get(to) || []).reduce((x, e) => x + Math.min(sim.get(e.id)!.offer, sim.get(e.id)!.cap), 0);
      const taken = (next.get(to) || []).reduce((x, e) => x + Math.min(sim.get(e.id)!.acc, sim.get(e.id)!.cap), 0);
      const want = Math.min(VALVE_MAX, Math.ceil(Math.min(offered, taken) * 100) / 100);
      if (want <= lim + 1e-3) continue;
      return {
        text: L(`Ein Ventil drosselt ${itemName(item)} auf ${fmt(lim)} m³/min – auf ${fmt(want)} m³/min öffnen.`, `A valve limits ${itemName(item)} to ${fmt(lim)} m³/min – open it to ${fmt(want)} m³/min.`),
        label: `${fmt(want)} m³/min`,
        apply: () => doc.patch<NodeEntity>(m.id, { limit: want >= VALVE_MAX ? undefined : want }),
      };
    }
  }
  return null;
}

/** Fehlendes Item: oberhalb mehr liefern (Zulieferung erhöhen, Miner übertakten). */
function supplyFixes(n: NodeEntity, item: string, missing: number): Fix[] {
  const fixes: Fix[] = [];
  const fr = factoryResult(doc, n.factoryId);
  for (const u of upstream(n.factoryId, n.id, item)) {
    const r = fr.nodes.get(u.id);
    if (!r) continue;
    if (u.kind === 'source' && (u.rate || 0) > 0 && (r.out[item] || 0) >= (u.rate || 0) * 0.995) {
      const rate = Math.ceil(((u.rate || 0) + missing) * 100) / 100;
      fixes.push({ text: L(`Zulieferung ${itemName(item)} von ${fmt(u.rate!)} auf ${fmt(rate)}/min erhöhen.`, `Raise the ${itemName(item)} supply from ${fmt(u.rate!)} to ${fmt(rate)}/min.`), label: `${fmt(rate)}/min`, apply: () => doc.patch<NodeEntity>(u.id, { rate }) });
      break;
    }
    if (u.kind === 'extractor' && u.building && r.eff >= 0.995) {
      const base = extractRate(u.building, u.purity);
      const c = ((r.out[item] || 0) + missing) / base;
      if (c <= 2.5) {
        const cc = Math.ceil(c * 1e4) / 1e4;
        fixes.push({ text: L(`${BUILDINGS[u.building].de} auf ${pct(cc)} übertakten (Power Shards).`, `Overclock ${BUILDINGS[u.building].n} to ${pct(cc)} (power shards).`), label: pct(cc), apply: () => doc.patch<NodeEntity>(u.id, { clock: cc }) });
      } else fixes.push({ text: L(`Ein weiteres Abbaugebäude auf einem ${itemName(item)}-Vorkommen setzen (es fehlen ${fmt(missing)}/min).`, `Place another extractor on a ${itemName(item)} node (${fmt(missing)}/min missing).`) });
      break;
    }
  }
  return fixes;
}

/** Freien Anschluss eines Gebäudes für ein Item finden. */
function freePort(n: NodeEntity, item: string, out: boolean): number {
  const uo = new Set<number>(), ui = new Set<number>();
  for (const e of doc.edges(n.factoryId).values()) { if (e.from === n.id) uo.add(e.fp ?? -1); if (e.to === n.id) ui.add(e.tp ?? -1); }
  const ps = ports(n);
  // Kreuzungs-Anschlüsse (bi) sind belegt, sobald irgendeine Verbindung daran hängt
  const used = (i: number) => (out ? uo : ui).has(i) || (!!ps[i].bi && (uo.has(i) || ui.has(i)));
  for (let i = 0; i < ps.length; i++) if ((ps[i].out === out || ps[i].bi) && !used(i) && (portItem(n, i, out) === item || (n.kind !== 'machine' && ps[i].fluid === isFluid(item)))) return i;
  return -1;
}

/** Drehung, damit der Anschluss von Zulieferung/Ausgang zum Gebäude zeigt. */
function ioRot(dx: number, dy: number, sink: boolean): number {
  if (!sink) return dx < 0 ? 0 : dx > 0 ? 2 : dy < 0 ? 1 : 3;
  return dx > 0 ? 0 : dx < 0 ? 2 : dy < 0 ? 3 : 1;
}

/** Zulieferung bzw. Ausgang direkt an einen Anschluss setzen und verbinden. */
function attachIO(n: NodeEntity, item: string, rate: number, out: boolean): (() => void) | undefined {
  const port = freePort(n, item, out);
  if (port < 0) return undefined;
  return () => {
    const p = portPos(n, port);
    const fluid = isFluid(item);
    const { max } = tierCaps(fluid);
    const x = Math.round(p.x + p.dx * 8 - 2), y = Math.round(p.y + p.dy * 8 - 2);
    const io: NodeEntity = { id: uid(), type: 'node', factoryId: n.factoryId, v: 0, kind: out ? 'sink' : 'source', item, rate: out ? 0 : Math.ceil(rate * 100) / 100, label: out ? 'target' : 'input', clock: 1, sloops: 0, x, y, rot: ioRot(p.dx, p.dy, out), lineId: n.lineId, h: n.h };
    const e: EdgeEntity = { id: uid(), type: 'edge', factoryId: n.factoryId, v: 0, from: out ? n.id : io.id, fp: out ? port : 0, to: out ? io.id : n.id, tp: out ? 0 : port, tier: tierFor(rate, fluid, max) };
    doc.batch(() => { doc.put(io); doc.put(e); });
    useUI.getState().select([io.id]);
  };
}

/**
 * Maschine bekommt ein Item, das ihr Rezept nicht braucht – gibt es ein freigeschaltetes Rezept
 * im selben Gebäude, das dasselbe herstellt und genau dieses Item verarbeitet (z. B. Gussschrauben
 * aus Eisenbarren statt Schrauben aus Eisenstangen), auf dieses umstellen.
 */
function recipeSwitchFixes(factoryId: string, n: NodeEntity, item: string): Fix[] {
  if (n.kind !== 'machine' || !n.recipe || !RECIPES[n.recipe]) return [];
  const cur = RECIPES[n.recipe];
  const set = doc.settings();
  const alts = unlockSet(set), ms = worldMilestones(doc);
  const mainOut = cur.out[0]?.[0];
  const edges = [...doc.edges(factoryId).values()];
  // Alle Anschlüsse, die belegt sind, müssen beim neuen Rezept noch passen
  const fits = (m: NodeEntity, rid: string) => {
    const ps = ports({ ...m, recipe: rid });
    return edges.every((e) => (e.from !== m.id || (ps[e.fp ?? 0]?.out ?? false)) && (e.to !== m.id || (ps[e.tp ?? 0] ? !ps[e.tp ?? 0].out : false)));
  };
  const cands = Object.keys(RECIPES).filter((id) => {
    const r = RECIPES[id];
    return id !== n.recipe && r.b === cur.b && r.out.some(([it]) => it === mainOut) && r.in.some(([it]) => it === item) && recipeUnlocked(id, ms, alts) && fits(n, id);
  });
  const out: Fix[] = [];
  for (const rid of cands.slice(0, 2)) {
    out.push({
      text: L(`Rezept auf „${recipeName(rid)}“ umstellen – das verarbeitet ${itemName(item)}.`, `Switch the recipe to “${recipeName(rid)}”, which uses ${itemName(item)}.`),
      label: L('Umstellen', 'Switch'),
      apply: () => doc.patch<NodeEntity>(n.id, { recipe: rid }),
    });
    // Gleiche Maschinen in der Fabrik, die ebenfalls dieses Item falsch bekommen
    const fr = factoryResult(doc, factoryId);
    const same = [...doc.nodes(factoryId).values()].filter((m) => m.kind === 'machine' && m.recipe === n.recipe
      && fr.nodes.get(m.id)?.issues.some((q) => q.kind === 'wrongItem' && q.item === item) && fits(m, rid));
    if (same.length > 1) out.push({
      text: L(`Alle ${same.length} Maschinen mit „${recipeName(n.recipe)}“, bei denen ${itemName(item)} ankommt, auf „${recipeName(rid)}“ umstellen.`, `Switch all ${same.length} machines on “${recipeName(n.recipe)}” that receive ${itemName(item)} to “${recipeName(rid)}”.`),
      label: L(`Alle ${same.length}`, `All ${same.length}`),
      apply: () => doc.commit(same.map((m) => ({ t: 'put' as const, e: { ...m, recipe: rid } }))),
    });
  }
  return out;
}

/** Lösungsvorschläge für ein Problem (aus der Simulation abgeleitet). */
export function suggestFixes(factoryId: string, is: Issue): Fix[] {
  const n = is.node ? doc.nodes(factoryId).get(is.node) : undefined;
  const fr = factoryResult(doc, factoryId);
  const r = n ? fr.nodes.get(n.id) : undefined;
  const item = is.item || '';
  const fixes: (Fix | null)[] = [];
  switch (is.kind) {
    case 'beltLimit': if (is.edge) fixes.push(upgradeFix(is.edge, is.a || 0)); break;
    case 'beltIn': if (is.edge) fixes.push(upgradeFix(is.edge, Math.max(is.b || 0, fr.edges.get(is.edge)?.offer || 0))); break;
    case 'beltOut': if (is.edge) fixes.push(upgradeFix(is.edge, is.b || 0)); break;
    case 'starved': {
      if (!n) break;
      const missing = (is.b || 0) - (is.a || 0);
      if (isFluid(item)) fixes.push(valveFix(factoryId, n.id, item, true));
      fixes.push(...supplyFixes(n, item, missing));
      if ((is.a || 0) > 1e-6) fixes.push(clockFix(n, (is.a || 0) / (is.b || 1), L(`passend zu den ${fmt(is.a || 0)}/min ${itemName(item)}, die ankommen`, `to match the ${fmt(is.a || 0)}/min ${itemName(item)} that arrive`)));
      if (!fixes.some((f) => f?.apply)) fixes.push(plannerFix(item, missing));
      break;
    }
    case 'noInput': {
      if (!n || !r) break;
      const need = r.nomIn[item] || 0;
      const a = attachIO(n, item, need, false);
      if (a) fixes.push({ text: L(`Zulieferung für ${fmt(need)}/min ${itemName(item)} anlegen und anschließen.`, `Add and connect a supply of ${fmt(need)}/min ${itemName(item)}.`), label: L('Anlegen', 'Add'), apply: a });
      if (RESOURCES.includes(item)) fixes.push({ text: L(`Oder einen Miner/eine Pumpe auf einem ${itemName(item)}-Vorkommen setzen (Rechtsklick → Vorkommen…).`, `Or place an extractor on a ${itemName(item)} node (right click → Resource node…).`) });
      else fixes.push(plannerFix(item, need));
      break;
    }
    case 'unconnectedOut': {
      if (!n || !r) break;
      const rate = r.nomOut[item] || 0;
      const a = attachIO(n, item, rate, true);
      if (a) fixes.push({ text: L(`Ausgang für ${itemName(item)} anlegen – dann läuft das Gebäude durch.`, `Add an output for ${itemName(item)} so the building can run.`), label: L('Anlegen', 'Add'), apply: a });
      fixes.push(clockFix(n, r.eff, L('weil der Rest ohnehin nicht abgenommen wird', 'since the rest is not taken anyway')));
      break;
    }
    case 'blocked': {
      if (!n || !r) break;
      if (isFluid(item)) fixes.push(valveFix(factoryId, n.id, item, false));
      fixes.push(clockFix(n, r.eff, L(`so viel ${itemName(item)}, wie weiter unten abgenommen wird`, `as much ${itemName(item)} as is taken downstream`)));
      fixes.push({ text: L(`Oder den Überschuss mit einem Splitter in einen Ausgang/AWESOME-Schredder leiten.`, `Or route the surplus via a splitter into an output/AWESOME sink.`) });
      break;
    }
    case 'unused': {
      if (!n) break;
      const a = Math.floor((is.a || 0) * 100) / 100;
      fixes.push({ text: L(`Zulieferung auf ${fmt(a)}/min senken – mehr wird nicht gebraucht.`, `Lower the supply to ${fmt(a)}/min – no more is needed.`), label: `${fmt(a)}/min`, apply: () => doc.patch<NodeEntity>(n.id, { rate: Math.max(0.01, a) }) });
      break;
    }
    case 'target': {
      if (!n) break;
      const missing = (is.b || 0) - (is.a || 0);
      fixes.push(plannerFix(item, missing));
      const a = Math.floor((is.a || 0) * 100) / 100;
      if (a > 0) fixes.push({ text: L(`Oder das Ziel auf ${fmt(a)}/min anpassen.`, `Or set the target to ${fmt(a)}/min.`), label: `${fmt(a)}/min`, apply: () => doc.patch<NodeEntity>(n.id, { rate: a }) });
      break;
    }
    case 'supplyShort': {
      if (!n) break;
      const missing = (is.b || 0) - (is.a || 0);
      const from = doc.flinks().filter((l) => l.to === factoryId && l.item === item).map((l) => doc.get<FactoryEntity>(l.from)).filter(Boolean) as FactoryEntity[];
      for (const f of from.slice(0, 2)) {
        fixes.push({
          text: L(`Fabrik „${f.name}“ muss ${fmt(missing)}/min mehr ${itemName(item)} liefern – dort ausbauen.`, `Factory “${f.name}” must deliver ${fmt(missing)}/min more ${itemName(item)} – expand it.`),
          label: L('Öffnen', 'Open'),
          apply: () => { useUI.getState().setFactory(f.id); useUI.getState().set({ view: 'plan', plannerOpen: CRAFTABLE_ITEMS.includes(item), plannerPreset: { item, rate: Math.ceil(missing * 100) / 100 } }); },
        });
      }
      break;
    }
    case 'wrongItem':
      if (n) fixes.push(...recipeSwitchFixes(factoryId, n, item));
      if (is.edge) fixes.push({ text: L(`Hier kommt ${itemName(item)} an, das nicht gebraucht wird: Sortierung am Splitter prüfen oder die Verbindung entfernen.`, `${itemName(item)} arrives here but isn't needed: check the splitter sorting or remove the connection.`), label: L('Entfernen', 'Remove'), apply: () => doc.del([is.edge!]) });
      break;
    case 'noExit':
      fixes.push({ text: L(`Am Splitter darf ${itemName(item)} durch keinen verbundenen Ausgang: eine Regel für das Item, „Nicht definiert“ oder „Überlauf“ setzen.`, `No connected output of the splitter lets ${itemName(item)} through: add a rule for the item, “Any undefined” or “Overflow”.`) });
      break;
    case 'portType':
      if (is.edge) fixes.push({ text: L('Band und Rohr passen nicht zusammen: Verbindung entfernen und an den richtigen Anschluss legen.', 'Belt and pipe do not match: remove the connection and use the right port.'), label: L('Entfernen', 'Remove'), apply: () => doc.del([is.edge!]) });
      break;
    case 'notDocked': {
      if (!n) break;
      const st = targetStation(n);
      const pos = st ? dockPosition(n) : null;
      if (st && pos) fixes.push({
        text: L(`Plattform direkt an den Bahnhof „${st.label || 'Bahnhof'}“ schieben – wie im Spiel hängen Plattformen hintereinander am Gleis.`,
          `Move the platform onto train station "${st.label || 'Train station'}" – like in-game, platforms sit in a row along the track.`),
        label: L('Andocken', 'Dock'), apply: () => doc.patch<NodeEntity>(n.id, pos),
      });
      else fixes.push({ text: L('Setze einen Bahnhof und schiebe die Plattform direkt daneben (gleiche Richtung, am Gleis).', 'Place a train station and put the platform right next to it (same direction, along the track).') });
      break;
    }
    case 'noRecipe': case 'noFuel':
      if (n) fixes.push({ text: is.kind === 'noRecipe' ? L('Rezept im Inspektor auswählen.', 'Pick a recipe in the inspector.') : L('Brennstoff im Inspektor auswählen.', 'Pick a fuel in the inspector.'), label: L('Auswählen', 'Select'), apply: () => useUI.getState().select([n.id]) });
      break;
  }
  return fixes.filter(Boolean) as Fix[];
}
