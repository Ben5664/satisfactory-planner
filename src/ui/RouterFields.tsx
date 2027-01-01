import { Picker, type Option } from './Picker';
import { ItemIcon } from './ItemIcon';
import { itemOptions } from './options';
import { doc } from '../model/doc';
import type { NodeEntity, SplitRule } from '../model/types';
import { ruleName, t } from '../i18n';
import { buildingAvailable, buildingName, isFluid, unlockSet } from '../game/data';
import { worldMilestones } from '../game/progress';
import { factoryResult } from '../game/calc';
import { common, patchNodes, withPrio, withRules } from '../game/bulk';
import { isItemRule, mergePrio, nodeBuilding, splitRules, MERGER, PRIO_MERGER, PROG_SPLITTER, SMART_SPLITTER } from '../game/geometry';

/** Splitter und Fusionator mit Einstellungen, für einen oder mehrere zugleich */

const SPLITTERS = ['Desc_ConveyorAttachmentSplitter_C', SMART_SPLITTER, PROG_SPLITTER], MERGERS = [MERGER, PRIO_MERGER];

/** Bauart tauschen wie im Spiel: Bänder und Regeln bleiben */
export function RouterKind({ nodes, onChange }: { nodes: NodeEntity[]; onChange?(building: string): void }) {
  const cur = nodeBuilding(nodes[0])!, unlocked = unlockSet(doc.settings()), ms = worldMilestones(doc);
  const list = (nodes[0].kind === 'splitter' ? SPLITTERS : MERGERS).filter((b) => b === cur || buildingAvailable(b, ms, unlocked));
  if (list.length < 2) return null;
  return (
    <div className="field"><label>{t('building')}</label>
      <Picker disabled={doc.readOnly} value={cur} options={list.map((b) => ({ value: b, label: buildingName(b), icon: b }))} onChange={(building) => { patchNodes(doc, nodes, { building }); onChange?.(building); }} />
    </div>
  );
}

const SPECIAL: [SplitRule, 'ruleAny' | 'ruleRest' | 'ruleOverflow' | 'ruleNone', 'ruleAnyHint' | 'ruleRestHint' | 'ruleOverflowHint' | 'ruleNoneHint'][] = [
  ['any', 'ruleAny', 'ruleAnyHint'], ['rest', 'ruleRest', 'ruleRestHint'], ['overflow', 'ruleOverflow', 'ruleOverflowHint'], ['none', 'ruleNone', 'ruleNoneHint'],
];

/** Zuerst die festen Regeln, dann was hier ankommt, dann alle übrigen Items */
function ruleOptions(nodes: NodeEntity[]): Option[] {
  const here = new Set<string>();
  for (const n of nodes) for (const it in factoryResult(doc, n.factoryId).nodes.get(n.id)?.in ?? {}) here.add(it);
  for (const n of nodes) for (const p of [1, 2, 3]) for (const r of splitRules(n, p)) if (isItemRule(r)) here.add(r);
  const solid = itemOptions(true).filter((o) => !isFluid(o.value));
  return [
    ...SPECIAL.map(([value, name, hint]) => ({ value, label: t(name), sub: t(hint) })),
    ...solid.filter((o) => here.has(o.value)).map((o) => ({ ...o, sub: t('ruleHere') })), ...solid.filter((o) => !here.has(o.value)),
  ];
}

/** Regeln je Ausgang am Intelligenten und am Programmierbaren Splitter */
export function SplitRules({ nodes }: { nodes: NodeEntity[] }) {
  const many = nodeBuilding(nodes[0]) === PROG_SPLITTER, ro = doc.readOnly, options = ruleOptions(nodes);
  return (
    <div className="field"><label>{t('splitRules')}</label>
      <div className="router">
        {([1, 2, 3] as const).map((port) => {
          const c = common(nodes, (n) => splitRules(n, port).join('|')), rules: SplitRule[] = c.value?.split('|') ?? [];
          const put = (r: SplitRule[]) => patchNodes(doc, nodes, withRules(port, r));
          return (
            <div key={port} className="router-row">
              <span>{t(port === 1 ? 'front' : port === 2 ? 'left' : 'right')}</span>
              <div>
                {many && rules.length > 1 && (
                  <div className="router-chips">
                    {rules.map((r) => (
                      <span key={r} className="chip">{isItemRule(r) && <ItemIcon id={r} size={16} />}{ruleName(r)}
                        {!ro && <button className="x" aria-label={`${t('delete')}: ${ruleName(r)}`} onClick={() => put(rules.filter((x) => x !== r))}>×</button>}
                      </span>
                    ))}
                  </div>
                )}
                {!(many && rules.length > 1) && <Picker disabled={ro} value={c.value} placeholder={c.mixed ? t('mixed') : undefined} options={options} onChange={(r) => put([r])} />}
                {/* „Beliebig“ lässt schon alles durch, „Nichts“ schließt den Ausgang: dazu passt keine zweite Regel */}
                {many && !ro && !c.mixed && !rules.includes('any') && !rules.includes('none') && (
                  <Picker value={undefined} placeholder={t('ruleAdd')} options={options.filter((o) => o.value !== 'any' && o.value !== 'none' && !rules.includes(o.value))} onChange={(r) => put([...rules, r])} />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Priorität je Eingang an der Prioritätsfusion */
export function MergePrios({ nodes }: { nodes: NodeEntity[] }) {
  return (
    <div className="field"><label>{t('mergePrios')}</label>
      <div className="router">
        {([0, 1, 2] as const).map((port) => {
          const c = common(nodes, (n) => mergePrio(n, port));
          return (
            <div key={port} className="router-row">
              <span>{t(port === 0 ? 'rear' : port === 1 ? 'left' : 'right')}</span>
              <div className="seg">{([1, 2, 3] as const).map((p) => (
                <button key={p} disabled={doc.readOnly} className={c.value === p ? 'on' : ''} aria-pressed={c.value === p} onClick={() => patchNodes(doc, nodes, withPrio(port, p))}>{t(p === 1 ? 'prioLow' : p === 2 ? 'prioMid' : 'prioHigh')}</button>
              ))}</div>
            </div>
          );
        })}
      </div>
      <div className="muted small">{t('prioHint')}</div>
    </div>
  );
}
