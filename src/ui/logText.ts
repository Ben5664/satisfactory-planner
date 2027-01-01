import { getLang, buildingName, fmt, itemName, MAM, recipeName } from '../game/data';
import type { EntityType, FactoryStatus, VehicleKind } from '../model/types';
import type { LogChange, LogDiff, LogEntry, LogVal } from '../game/changelog';
import { MILESTONE_GOALS, PHASE_GOALS, goalName } from '../game/goals';
import { t, type TKey } from '../i18n';
import { statusLabel } from './factoryStatus';
import { fmtTrip, VEHICLES } from '../game/transport';

/** Texte des Änderungsverlaufs */
type Lang2 = [de: string, en: string];
const say = ([de, en]: Lang2) => (getLang() === 'de' ? de : en);

/** Einzahl, Mehrzahl */
const NOUN: Record<EntityType | 'pipe', [Lang2, Lang2]> = {
  node: [['Gebäude', 'building'], ['Gebäude', 'buildings']], edge: [['Band', 'belt'], ['Bänder', 'belts']], pipe: [['Rohr', 'pipe'], ['Rohre', 'pipes']],
  factory: [['Fabrik', 'factory'], ['Fabriken', 'factories']], line: [['Linie', 'line'], ['Linien', 'lines']], flink: [['Verbindung', 'link'], ['Verbindungen', 'links']],
  route: [['Route', 'route'], ['Routen', 'routes']], rail: [['Gleis', 'track'], ['Gleise', 'tracks']], rjoint: [['Gleis', 'track'], ['Gleise', 'tracks']], rsignal: [['Signal', 'signal'], ['Signale', 'signals']],
  todo: [['To-do', 'to-do'], ['To-dos', 'to-dos']],
  template: [['Vorlage', 'template'], ['Vorlagen', 'templates']], goal: [['Ziel', 'goal'], ['Ziele', 'goals']], settings: [['Einstellungen', 'settings'], ['Einstellungen', 'settings']],
};
const ADDED: Lang2 = ['hinzugefügt', 'added'], DELETED: Lang2 = ['gelöscht', 'deleted'], CHANGED: Lang2 = ['geändert', 'changed'], MOVED: Lang2 = ['verschoben', 'moved'], BUILT: Lang2 = ['als gebaut abgehakt', 'ticked as built'];

/** Felder ohne Werte */
const DONE: Record<string, Lang2> = {
  pos: MOVED, rot: ['gedreht', 'rotated'], map: ['auf der Karte verschoben', 'moved on the map'], route: ['Verlauf geändert', 'rerouted'], notes: ['Notizen geändert', 'notes changed'],
  color: ['Farbe geändert', 'colour changed'], rules: ['Regeln je Ausgang geändert', 'output rules changed'], prios: ['Prioritäten geändert', 'priorities changed'], stops: ['Halte geändert', 'stops changed'], goods: ['Güter geändert', 'goods changed'],
  have: ['Fortschritt eingetragen', 'progress entered'], content: ['Inhalt geändert', 'content changed'],
};
const FIELD: Record<string, Lang2> = {
  recipe: ['Rezept', 'Recipe'], item: ['Item', 'Item'], rate: ['Menge', 'Rate'], clock: ['Taktrate', 'Clock speed'], sloops: ['Somersloops', 'Somersloops'], purity: ['Reinheit', 'Purity'], building: ['Gebäude', 'Building'],
  count: ['Anzahl', 'Count'], h: ['Höhe', 'Height'], lineId: ['Linie', 'Line'], label: ['Beschriftung', 'Label'], text: ['Text', 'Text'], mode: ['Modus', 'Mode'], limit: ['Durchfluss', 'Flow limit'], tier: ['Stufe', 'Tier'],
  name: ['Name', 'Name'], status: ['Umsetzung', 'Progress'], hubMode: ['Art des Lagers', 'Storage type'], vehicle: ['Fahrzeug', 'Vehicle'], cars: ['Güterwagen', 'Freight cars'], fluidCars: ['Flüssigkeitswagen', 'Fluid cars'], locos: ['Loks', 'Locomotives'],
  roundTrip: ['Rundfahrt', 'Round trip'], kind: ['Art', 'Type'], worldName: ['Name der Welt', 'World name'],
};
/** Ja/Nein-Felder: eingeschaltet, ausgeschaltet */
const SWITCH: Record<string, [Lang2, Lang2]> = {
  built: [BUILT, ['Haken „gebaut“ entfernt', 'no longer ticked as built']], done: [['erledigt', 'done'], ['wieder offen', 'reopened']], hub: [['ist jetzt Zentrallager', 'is now a central storage'], ['ist kein Zentrallager mehr', 'is no longer a central storage']],
  pull: [['gibt nur ab, was Fabriken abholen', 'only hands over what factories take'], ['gibt alles ab', 'hands over everything']], take: [['nimmt alles, was geliefert wird', 'takes everything delivered'], ['nimmt nur die eingestellte Menge', 'takes only the set rate']],
  fixedCars: [['Wagen fest je Plattform', 'cars fixed per platform'], ['Wagen nicht mehr fest je Plattform', 'cars no longer fixed per platform']],
  blockOut: [['unverbundene Ausgänge stauen', 'unconnected outputs back up'], ['unverbundene Ausgänge stauen nicht mehr', 'unconnected outputs no longer back up']],
  extIn: [['unverbundene Eingänge gelten als versorgt', 'unconnected inputs count as supplied'], ['unverbundene Eingänge gelten nicht mehr als versorgt', 'unconnected inputs no longer count as supplied']],
};

const MAX_NAMES = 6;
const names = (ids: string[], f: (id: string) => string) => ids.slice(0, MAX_NAMES).map(f).join(', ') + (ids.length > MAX_NAMES ? ` +${ids.length - MAX_NAMES}` : '');
const researchName = (id: string) => { const m = MAM.find((x) => x.id === id); return m ? (getLang() === 'de' && m.de) || m.n : id; };
const quote = (s: string) => (getLang() === 'de' ? `„${s}“` : `“${s}”`);

function value(f: string, v: LogVal, edge: boolean): string {
  if (f === 'limit' && v === null) return say(['ganz offen', 'fully open']);
  if (v === null) return '–';
  switch (f) {
    case 'recipe': return recipeName(String(v));
    case 'item': return itemName(String(v));
    case 'building': return buildingName(String(v));
    case 'clock': return `${fmt(+v * 100)} %`;
    case 'rate': return `${fmt(+v)}/min`;
    case 'limit': return `${fmt(+v)} m³/min`;
    case 'h': return `${fmt(+v)} m`;
    case 'tier': return edge ? `Mk.${v}` : String(v);
    case 'purity': case 'mode': return t(v as TKey);
    case 'status': return statusLabel(v as FactoryStatus);
    case 'hubMode': return t(v === 'store' ? 'hubStore' : 'hubDist');
    case 'vehicle': return VEHICLES[v as VehicleKind][getLang()];
    case 'roundTrip': return `${fmtTrip(+v)} min`;
    case 'kind': return t(v === 'path' ? 'rlPath' : 'rlBlock');
    case 'name': case 'text': case 'label': case 'lineId': case 'worldName': return quote(String(v));
    default: return typeof v === 'number' ? fmt(v) : String(v);
  }
}

function diffText(d: LogDiff, edge: boolean): string {
  const [f, from, to] = d;
  if (from === undefined || to === undefined) return say(DONE[f] || CHANGED);
  if (Array.isArray(from) && Array.isArray(to)) {
    const nm = f === 'alts' ? recipeName : researchName;
    return [to.length && `${say(['freigeschaltet', 'unlocked'])}: ${names(to, nm)}`, from.length && `${say(['gesperrt', 'locked'])}: ${names(from, nm)}`].filter(Boolean).join(' · ');
  }
  if (SWITCH[f]) return say(SWITCH[f][to && to !== 'false' ? 0 : 1]);
  const label = say(FIELD[f] || [f, f]);
  return from === null ? `${label} ${value(f, to, edge)}` : `${label} ${value(f, from, edge)} → ${value(f, to, edge)}`;
}

/** Was geschehen ist, ohne zu sagen womit: „Taktrate 100 % → 150 %“ */
export function actionText(c: LogChange): string {
  if (c.op === 'add') return say(ADDED);
  if (c.op === 'del') return say(DELETED) + (c.m ? say([` (mit ${c.m} Gebäuden)`, ` (with ${c.m} buildings)`]) : '');
  return (c.d || []).map((d) => diffText(d, c.t === 'edge')).join(', ') || say(CHANGED);
}

const noun = (c: LogChange, n: number) => say(NOUN[c.t === 'edge' && c.fl ? 'pipe' : c.t][n === 1 ? 0 : 1]);

/** Womit: „4× Konstruktor · Eisenplatte“ */
export function subjectText(c: LogChange): string {
  const many = c.c > 1 ? `${c.c}× ` : '';
  if (c.t === 'node' && (c.k || c.b)) {
    const what = c.k === 'source' || c.k === 'sink' || c.k === 'note' ? t(c.k) : c.b ? buildingName(c.b) : noun(c, 1);
    return many + [what, c.r ? recipeName(c.r) : c.i && itemName(c.i), c.n && quote(c.n)].filter(Boolean).join(' · ');
  }
  if (c.t === 'goal') { const g = [...PHASE_GOALS, ...MILESTONE_GOALS].find((x) => x.id === c.n); return `${noun(c, 1)} ${quote(g ? goalName(g) : c.n || '?')}`; }
  if (c.n) return `${many}${noun(c, 1)} ${c.t === 'flink' ? c.n + (c.i ? ` · ${itemName(c.i)}` : '') : quote(c.n)}`;
  return c.c > 1 ? `${c.c} ${noun(c, c.c)}` : noun(c, 1);
}
export const changeText = (c: LogChange) => `${subjectText(c)}: ${actionText(c)}`;

const only = (c: LogChange, f: string[]) => c.op === 'mod' && !!c.d?.length && c.d.every((d) => f.includes(d[0]));

/** Zeilen zum Aufklappen; reines Verschieben vieler verschiedener Gebäude ist eine Zeile */
export function rows(e: LogEntry): LogChange[] {
  const moved = e.c.filter((c) => c.t === 'node' && only(c, ['pos', 'rot']));
  if (moved.length < 3) return e.c;
  return [...e.c.filter((c) => !moved.includes(c)), { op: 'mod', t: 'node', c: moved.reduce((a, c) => a + c.c, 0), d: [['pos']], ids: moved.flatMap((c) => c.ids || []) }];
}

/** Eine Zeile für den ganzen Eintrag: „12 Gebäude hinzugefügt · 3 Gebäude verschoben“ */
export function headline(e: LogEntry): string {
  const list = rows(e);
  const lead = e.w ? say(e.w === 'import' ? ['Datei importiert', 'File imported'] : ['Sicherung zurückgeholt', 'Backup restored']) + (e.wd ? ` (${e.wd})` : '') : '';
  if (!lead && list.length === 1) return changeText(list[0]);
  // Je Tätigkeit ein Teil: „1 Fabrik, 3 Gebäude hinzugefügt“
  const by = new Map<string, { verb: Lang2; what: Map<string, { c: LogChange; n: number }> }>();
  for (const c of list) {
    const verb = c.op === 'add' ? ADDED : c.op === 'del' ? DELETED : only(c, ['pos', 'rot']) ? MOVED : only(c, ['built']) && c.d![0][2] === true ? BUILT : CHANGED;
    let g = by.get(verb[0]);
    if (!g) by.set(verb[0], (g = { verb, what: new Map() }));
    const key = c.t + (c.fl ? 'p' : ''), had = g.what.get(key);
    if (had) had.n += c.c; else g.what.set(key, { c, n: c.c });
  }
  const parts = [...by.values()].map(({ verb, what }) => `${[...what.values()].map(({ c, n }) => (c.t === 'settings' ? noun(c, 1) : `${n} ${noun(c, n)}`)).join(', ')} ${say(verb)}`);
  return [lead, ...parts].filter(Boolean).join(' · ');
}
