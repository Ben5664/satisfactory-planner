import { getLang } from './game/data';

const de = {
  appName: 'Satisfactory Planer',
  plan: 'Plan', overview: 'Übersicht', recipes: 'Freischaltungen', world: 'Welt & Team',
  factories: 'Fabriken', newFactory: 'Neue Fabrik', factoryName: 'Name der Fabrik', rename: 'Umbenennen', delete: 'Löschen',
  lines: 'Produktionslinien', newLine: 'Neue Linie', allLines: 'Alle anzeigen', noLines: 'Noch keine Linien. Markiere Maschinen und lege eine Linie an.',
  add: 'Hinzufügen', machine: 'Maschine', extractor: 'Abbau', generator: 'Generator', source: 'Quelle', sink: 'Ausgang', note: 'Notiz',
  raw: 'Rohstoff', input: 'Eingang', target: 'Ziel', surplus: 'Überschuss', unlimited: 'nimmt alles auf',
  noRecipe: 'Kein Rezept', alreadyConnected: 'Schon verbunden', noMatchingItem: 'Kein passendes Item für diese Verbindung',
  foundations: 'Fundamente', foundation: 'Fundament', altUnlocked: 'Alternativrezepte freigeschaltet', change: 'ändern', autoPlan: 'Automatisch planen', planner: 'Produktionsplaner',
  targets: 'Ziele (pro Minute)', inputs: 'Vorhandene Eingänge (pro Minute)', addRow: '+ Zeile', item: 'Item', rate: 'Menge/min',
  objective: 'Optimieren auf', objResources: 'Wenig Rohstoffe', objPower: 'Wenig Strom', objBuildings: 'Wenige Gebäude',
  maxClock: 'Max. Taktrate', calculate: 'Berechnen', insert: 'In Fabrik einfügen', cancel: 'Abbrechen', close: 'Schließen',
  asLine: 'Als Produktionslinie anlegen', lineName: 'Name der Linie', resultMachines: 'Maschinen', resultRaw: 'Rohstoffe', resultSurplus: 'Nebenprodukte',
  power: 'Strom', powerUse: 'Verbrauch', powerGen: 'Erzeugung', shards: 'Power Shards', sloops: 'Somersloops',
  count: 'Anzahl', clock: 'Taktrate %', recipe: 'Rezept', building: 'Gebäude', purity: 'Reinheit', impure: 'Unrein', normal: 'Normal', pure: 'Rein',
  fuel: 'Brennstoff', perRow: 'Pro Reihe', rotate: 'Drehen (R)', duplicate: 'Duplizieren (Strg+D)', line: 'Produktionslinie', none: '– keine –',
  inputsLabel: 'Eingänge', outputsLabel: 'Ausgänge', connections: 'Verbindungen', efficiency: 'Auslastung',
  selected: 'ausgewählt', assignLine: 'Linie zuweisen', fit: 'Ansicht anpassen (F)', snap8: 'Am Fundament (8 m) einrasten',
  undo: 'Rückgängig', redo: 'Wiederholen', search: 'Suchen…', all: 'Alle', unlockAll: 'Alle freischalten', lockAll: 'Alle sperren',
  altHint: 'Freigeschaltete Alternativrezepte gelten für die ganze Welt und werden im Planer und in der Rezeptauswahl verwendet.',
  status: 'Status', ok: 'Läuft', bottleneck: 'Engpass', machines: 'Maschinen', factory: 'Fabrik',
  totalPower: 'Gesamtstrom', lineOverview: 'Alle Produktionslinien', factoryOverview: 'Fabriken', worldTotals: 'Gesamte Welt',
  emptyFactory: 'Diese Fabrik ist leer. Wähle links ein Gebäude und klicke in den Plan – oder nutze „Automatisch planen“.',
  noFactory: 'Lege links eine Fabrik an, um zu starten.',
  local: 'Lokal (dieser Browser)', online: 'Online', you: 'du', viewer: 'Betrachter', editor: 'Bearbeiter', owner: 'Besitzer',
  readOnly: 'Nur ansehen', name: 'Dein Name', signIn: 'Anmelden', signUp: 'Registrieren', signOut: 'Abmelden', email: 'E-Mail', password: 'Passwort',
  worlds: 'Welten', newWorld: 'Neue Welt', worldName: 'Name der Welt', join: 'Beitreten', inviteCode: 'Einladungscode', invite: 'Einladen',
  createInviteEditor: 'Code für Bearbeiter', createInviteViewer: 'Code für Betrachter', members: 'Mitglieder', open: 'Öffnen',
  exportJson: 'Exportieren (JSON)', importJson: 'Importieren (JSON)', switchWorld: 'Welt wechseln',
  hintCanvas: 'Linke Taste ziehen: Bereich markieren · Rechte/mittlere Taste ziehen: Ansicht verschieben · Mausrad: zoomen · Vom Anschluss ziehen: Band/Rohr · R: drehen · 1–6: Bandstufe · Rechtsklick: Menü',
  details: 'Details', perMin: '/min', got: 'erhalten', need: 'benötigt', overflow: 'Überlauf', deleteConfirm: 'Wirklich löschen?',
  localHint: 'Ohne Server gespeichert in diesem Browser. Mehrere Tabs synchronisieren sich live.',
  onlineHint: 'Mit Konto anmelden, um gemeinsam live zu planen.', offline: 'Offline', connecting: 'Verbinde…', error: 'Fehler',
  addHere: 'Hier hinzufügen', planHere: 'Hier automatisch planen', label: 'Beschriftung', belt: 'Band', newLineFromSel: 'Linie aus Auswahl',
  balance: 'Bilanz', produced: 'produziert', consumed: 'verbraucht', machineList: 'Gebäude', goTo: 'Anzeigen', sinkRate: 'Ziel/min (0 = ohne Ziel)', external: 'extern', extHint: 'Nicht verbunden: gilt als von außen versorgt',
  palette: 'Gebäude', lockedFrom: 'ab Stufe', tier: 'Stufe', progress: 'Fortschritt (höchste Meilensteinstufe)',
  simulation: 'Simulation', blockOut: 'Unverbundene Ausgänge stauen (wie im Spiel)', extIn: 'Unverbundene Eingänge gelten als extern versorgt',
  newBelts: 'Neue Bänder', newPipes: 'Neue Rohre', animation: 'Animation', placeHint: 'Klicken: platzieren · R: drehen · Rechtsklick/Esc: fertig',
  beltLabel: 'Förderband', pipeLabel: 'Rohr', throughput: 'Durchsatz', capacity: 'Kapazität', issues: 'Probleme', noIssues: 'Keine Probleme – alles läuft.',
  itemBalance: 'Item-Bilanz', net: 'Netto', buildIt: 'In Fabrik bauen', received: 'erhalten', resource: 'Rohstoff', chooseRecipe: 'Rezept wählen…',
  locked: 'gesperrt', paste: 'Einfügen (Strg+V)', copy: 'Kopieren (Strg+C)', tierInfo: 'Bänder bis Mk.{b}, Rohre bis Mk.{p}', allUnlocked: 'alles',
  buildings: 'Gebäude', belts: 'Bänder', unlocks: 'Freischaltungen', maxBeltUsed: 'Höchste Bandstufe', recalcPlan: 'Neu berechnen',
  ports: 'Anschlüsse', front: 'Vorne', planBuildHint: 'Baut einzelne Maschinen mit Splitter- und Merger-Ketten und passenden Bandstufen.',
  altRecipes: 'Alternativrezepte', machinesTotal: 'Gebäude gesamt', flowOn: 'auf', select: 'Auswählen',
};
type Dict = typeof de;
const en: Dict = {
  appName: 'Satisfactory Planner',
  plan: 'Plan', overview: 'Overview', recipes: 'Unlocks', world: 'World & team',
  factories: 'Factories', newFactory: 'New factory', factoryName: 'Factory name', rename: 'Rename', delete: 'Delete',
  lines: 'Production lines', newLine: 'New line', allLines: 'Show all', noLines: 'No lines yet. Select machines and create a line.',
  add: 'Add', machine: 'Machine', extractor: 'Extraction', generator: 'Generator', source: 'Source', sink: 'Output', note: 'Note',
  raw: 'Raw', input: 'Input', target: 'Target', surplus: 'Surplus', unlimited: 'accepts everything',
  noRecipe: 'No recipe', alreadyConnected: 'Already connected', noMatchingItem: 'No matching item for this connection',
  foundations: 'foundations', foundation: 'foundation', altUnlocked: 'alternate recipes unlocked', change: 'change', autoPlan: 'Auto plan', planner: 'Production planner',
  targets: 'Targets (per minute)', inputs: 'Available inputs (per minute)', addRow: '+ row', item: 'Item', rate: 'Amount/min',
  objective: 'Optimise for', objResources: 'Fewest resources', objPower: 'Least power', objBuildings: 'Fewest buildings',
  maxClock: 'Max clock', calculate: 'Calculate', insert: 'Insert into factory', cancel: 'Cancel', close: 'Close',
  asLine: 'Create as production line', lineName: 'Line name', resultMachines: 'Machines', resultRaw: 'Resources', resultSurplus: 'By-products',
  power: 'Power', powerUse: 'Consumption', powerGen: 'Generation', shards: 'Power shards', sloops: 'Somersloops',
  count: 'Count', clock: 'Clock %', recipe: 'Recipe', building: 'Building', purity: 'Purity', impure: 'Impure', normal: 'Normal', pure: 'Pure',
  fuel: 'Fuel', perRow: 'Per row', rotate: 'Rotate (R)', duplicate: 'Duplicate (Ctrl+D)', line: 'Production line', none: '– none –',
  inputsLabel: 'Inputs', outputsLabel: 'Outputs', connections: 'Connections', efficiency: 'Utilisation',
  selected: 'selected', assignLine: 'Assign line', fit: 'Fit view (F)', snap8: 'Snap to foundation (8 m)',
  undo: 'Undo', redo: 'Redo', search: 'Search…', all: 'All', unlockAll: 'Unlock all', lockAll: 'Lock all',
  altHint: 'Unlocked alternate recipes apply to the whole world and are used by the planner and recipe picker.',
  status: 'Status', ok: 'Running', bottleneck: 'Bottleneck', machines: 'Machines', factory: 'Factory',
  totalPower: 'Total power', lineOverview: 'All production lines', factoryOverview: 'Factories', worldTotals: 'Whole world',
  emptyFactory: 'This factory is empty. Pick a building on the left and click into the plan – or use “Auto plan”.',
  noFactory: 'Create a factory on the left to get started.',
  local: 'Local (this browser)', online: 'Online', you: 'you', viewer: 'Viewer', editor: 'Editor', owner: 'Owner',
  readOnly: 'View only', name: 'Your name', signIn: 'Sign in', signUp: 'Sign up', signOut: 'Sign out', email: 'Email', password: 'Password',
  worlds: 'Worlds', newWorld: 'New world', worldName: 'World name', join: 'Join', inviteCode: 'Invite code', invite: 'Invite',
  createInviteEditor: 'Code for editors', createInviteViewer: 'Code for viewers', members: 'Members', open: 'Open',
  exportJson: 'Export (JSON)', importJson: 'Import (JSON)', switchWorld: 'Switch world',
  hintCanvas: 'Left drag: select area · Right/middle drag: pan · Wheel: zoom · Drag from a port: belt/pipe · R: rotate · 1–6: belt tier · Right click: menu',
  details: 'Details', perMin: '/min', got: 'received', need: 'needed', overflow: 'Overflow', deleteConfirm: 'Really delete?',
  localHint: 'Stored in this browser without a server. Multiple tabs sync live.',
  onlineHint: 'Sign in to plan together live.', offline: 'Offline', connecting: 'Connecting…', error: 'Error',
  addHere: 'Add here', planHere: 'Auto plan here', label: 'Label', belt: 'Belt', newLineFromSel: 'Line from selection',
  balance: 'Balance', produced: 'produced', consumed: 'consumed', machineList: 'Buildings', goTo: 'Show', sinkRate: 'Target/min (0 = none)', external: 'external', extHint: 'Not connected: assumed to be supplied externally',
  palette: 'Buildings', lockedFrom: 'from tier', tier: 'Tier', progress: 'Progress (highest milestone tier)',
  simulation: 'Simulation', blockOut: 'Unconnected outputs back up (like in-game)', extIn: 'Unconnected inputs count as externally supplied',
  newBelts: 'New belts', newPipes: 'New pipes', animation: 'Animation', placeHint: 'Click: place · R: rotate · Right click/Esc: done',
  beltLabel: 'Conveyor belt', pipeLabel: 'Pipe', throughput: 'Throughput', capacity: 'Capacity', issues: 'Issues', noIssues: 'No issues – everything runs.',
  itemBalance: 'Item balance', net: 'Net', buildIt: 'Build in factory', received: 'received', resource: 'Resource', chooseRecipe: 'Choose recipe…',
  locked: 'locked', paste: 'Paste (Ctrl+V)', copy: 'Copy (Ctrl+C)', tierInfo: 'Belts up to Mk.{b}, pipes up to Mk.{p}', allUnlocked: 'everything',
  buildings: 'Buildings', belts: 'Belts', unlocks: 'Unlocks', maxBeltUsed: 'Highest belt tier', recalcPlan: 'Recalculate',
  ports: 'Ports', front: 'Front', planBuildHint: 'Builds individual machines with splitter and merger chains and fitting belt tiers.',
  altRecipes: 'Alternate recipes', machinesTotal: 'Buildings total', flowOn: 'on', select: 'Select',
};

export type TKey = keyof Dict;
export const t = (k: TKey) => (getLang() === 'de' ? de : en)[k];

const ISSUE_DE: Record<string, string> = {
  noRecipe: 'Kein Rezept gewählt', noInput: 'Eingang fehlt: {item}', starved: 'Zu wenig {item} ({a} von {b}/min)',
  beltIn: 'Band zu langsam am Eingang: Mk.{tier} für {item}', beltOut: 'Band zu langsam am Ausgang: Mk.{tier} ({a}/min)',
  blocked: 'Rückstau: {item} wird nicht abgenommen', unconnectedOut: 'Ausgang nicht verbunden: {item}',
  wrongItem: 'Falsches Item auf dem Band: {item}', portType: 'Band und Rohr passen nicht zusammen',
  beltLimit: 'Band Mk.{tier} ist Engpass: {a} gewollt, max. {b}/min', target: 'Ziel nicht erreicht: {a} von {b}/min',
  noFuel: 'Kein Brennstoff gewählt', unused: 'Nur {a} von {b}/min abgenommen',
};
const ISSUE_EN: Record<string, string> = {
  noRecipe: 'No recipe selected', noInput: 'Missing input: {item}', starved: 'Not enough {item} ({a} of {b}/min)',
  beltIn: 'Input belt too slow: Mk.{tier} for {item}', beltOut: 'Output belt too slow: Mk.{tier} ({a}/min)',
  blocked: 'Backed up: {item} is not taken', unconnectedOut: 'Output not connected: {item}',
  wrongItem: 'Wrong item on the belt: {item}', portType: 'Belt and pipe do not match',
  beltLimit: 'Belt Mk.{tier} is the bottleneck: {a} wanted, max {b}/min', target: 'Target not reached: {a} of {b}/min',
  noFuel: 'No fuel selected', unused: 'Only {a} of {b}/min taken',
};

/** Lesbarer Text zu einem Simulationsproblem. */
export function issueText(is: { kind: string; item?: string; a?: number; b?: number; tier?: number }, itemName: (id: string) => string, fmt: (n: number) => string): string {
  const tpl = (getLang() === 'de' ? ISSUE_DE : ISSUE_EN)[is.kind] || is.kind;
  return tpl
    .replace('{item}', is.item ? itemName(is.item) : '?')
    .replace('{a}', is.a !== undefined ? fmt(is.a) : '?')
    .replace('{b}', is.b !== undefined ? fmt(is.b) : '?')
    .replace('{tier}', String(is.tier ?? '?'));
}
