import { RECIPES, ITEMS, RESOURCES } from './data';
import type { PlanResult } from './solver';

/**
 * Import von Plänen aus dem Satisfactory-Tools-Planer (satisfactorytools.com, Export „.sft“).
 * Format: Kommentarzeilen mit „#“, dann eine Zeile „1“ + Base64 von zlib-komprimiertem JSON
 * { type: 'sftools-plans', roots: [{ type: 'plan', node: { name, data: JSON-String, subplans } }] }.
 * data.graph.nodes: mine | input | recipe | product | byproduct | sink.
 */

export interface SftPlan {
  name: string;
  plan: PlanResult;
  targets: { item: string; rate: number }[];
  /** Im Plan aktivierte Alternativrezepte */
  alts: string[];
  /** Rezepte im Plan (für die Freischalt-Prüfung) */
  recipes: string[];
  warnings: string[];
  /** Taktraten aus dem Plan: über 100 % / Somersloops */
  overclocked: boolean;
  sloops: boolean;
  /** Höchste Taktrate im Plan (1 = 100 %), für den Aufbau */
  maxClock: number;
}

interface SftNode { type: string; itemClassName?: string; amount?: number; recipeClassName?: string; machineClassName?: string; target?: number; groups?: { machines: number; clockSpeed: number; sloops: number }[] }
interface SftPlanData { requests?: { itemClassName: string; ratePerMinute: number }[]; inputs?: { itemClassName: string; amount: number }[]; settings?: { enabledRecipes?: string[] }; graph?: { nodes?: SftNode[] } }
interface SftRoot { type: string; node?: { name?: string; data?: string; subplans?: SftRoot[] }; children?: SftRoot[]; name?: string }

async function inflate(bytes: Uint8Array): Promise<string> {
  const ds = new DecompressionStream('deflate');
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(ds);
  return await new Response(stream).text();
}

/** Text der Datei → JSON (komprimiertes .sft oder schon entpacktes JSON) */
export async function decodeSft(text: string): Promise<unknown> {
  const t = text.trim();
  if (t.startsWith('{')) return JSON.parse(t);
  const line = t.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  if (!line) throw new Error('Leere Datei');
  // Erstes Zeichen = Formatversion, Rest Base64 (zlib)
  const b64 = /^[0-9]/.test(line) ? line.slice(1) : line;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return JSON.parse(await inflate(bytes));
}

function planFrom(name: string, data: SftPlanData): SftPlan {
  const plan: PlanResult = { ok: true, recipes: [], mined: {}, inputsUsed: {}, surplus: {} };
  const warnings: string[] = [];
  const targets: { item: string; rate: number }[] = [];
  const recipes: string[] = [];
  let overclocked = false, sloops = false, maxClock = 1;
  const add = (r: Record<string, number>, k: string, v: number) => { r[k] = (r[k] || 0) + v; };
  for (const n of data.graph?.nodes || []) {
    const it = n.itemClassName, amt = n.amount || 0;
    switch (n.type) {
      case 'mine':
        if (!it) break;
        if (RESOURCES.includes(it)) add(plan.mined, it, amt);
        else { add(plan.inputsUsed, it, amt); warnings.push(`Unbekannter Rohstoff ${it} → als Zulieferung`); }
        break;
      case 'input':
        if (it) add(plan.inputsUsed, it, amt);
        break;
      case 'recipe': {
        const id = n.recipeClassName || '';
        if (!RECIPES[id]) { warnings.push(`Rezept ${id} gibt es in den Spieldaten des Planers nicht – übersprungen`); break; }
        // target = Maschinen auf 100 % (Somersloops wirken nur auf die Ausgabe)
        const m = n.target ?? (n.groups || []).reduce((s, g) => s + g.machines * g.clockSpeed / 100, 0);
        if (m > 1e-9) { plan.recipes.push({ recipe: id, machines: m }); recipes.push(id); }
        for (const g of n.groups || []) {
          if (g.clockSpeed > 100 + 1e-6) { overclocked = true; maxClock = Math.max(maxClock, Math.min(2.5, g.clockSpeed / 100)); }
          if (g.sloops > 0) sloops = true;
        }
        break;
      }
      case 'product':
        if (it) targets.push({ item: it, rate: amt });
        break;
      case 'byproduct':
      case 'sink':
        if (it && ITEMS[it]) add(plan.surplus, it, amt);
        break;
      default:
        warnings.push(`Unbekannter Knotentyp „${n.type}“ – übersprungen`);
    }
  }
  // Ohne Produkt-Knoten: die Anforderungen als Ziel nehmen
  if (!targets.length) for (const r of data.requests || []) targets.push({ item: r.itemClassName, rate: r.ratePerMinute });
  plan.targets = targets;
  if (!plan.recipes.length) { plan.ok = false; plan.message = 'Der Plan enthält keine Maschinen (noch nicht berechnet?).'; }
  const alts = (data.settings?.enabledRecipes || []).filter((id) => RECIPES[id]?.alt);
  if (sloops) warnings.push('Der Plan nutzt Somersloops – die Maschinenzahl stimmt, die Somersloops musst du selbst setzen.');
  return { name, plan, targets, alts, recipes, warnings, overclocked, sloops, maxClock };
}

/** Alle Pläne (auch Unterpläne und Ordner) aus einer Export-Datei */
export async function parseSft(text: string): Promise<SftPlan[]> {
  const j = (await decodeSft(text)) as { type?: string; roots?: SftRoot[] } & SftRoot;
  const out: SftPlan[] = [];
  const walk = (r: SftRoot, prefix: string) => {
    const name = r.node?.name || r.name || 'Plan';
    if (r.type === 'plan' && r.node?.data) {
      try { out.push(planFrom(prefix + name, JSON.parse(r.node.data))); } catch { /* defekter Plan */ }
    }
    for (const s of r.node?.subplans || []) walk(s, prefix + name + ' / ');
    for (const c of r.children || []) walk(c, r.type === 'plan' ? prefix : prefix + name + ' / ');
  };
  if (j.type === 'sftools-plans' && Array.isArray(j.roots)) for (const r of j.roots) walk(r, '');
  else if (j.type === 'plan') walk(j, '');
  if (!out.length) throw new Error('Keine Pläne in der Datei gefunden. Erwartet wird ein Export aus satisfactorytools.com (Planer → Exportieren).');
  return out;
}
