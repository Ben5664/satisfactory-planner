import { useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { NumberField } from './NumberField';
import { Picker } from './Picker';
import { ItemIcon } from './ItemIcon';
import { buildingRecipeOptions, extractorOptions, fuelOptions, itemOptions, resourceOptions } from './options';
import { doc } from '../model/doc';
import type { NodeEntity, SplitRule } from '../model/types';
import { useUI } from '../state/ui';
import { t } from '../i18n';
import { BUILDINGS, PURITY_KEYS, buildingName, itemName, recipeName, shardsFor, unlockSet } from '../game/data';
import { worldMilestones } from '../game/progress';
import { common, extractorKey, patchNodes, tally, withExtractor, withRule, type NodeGroup, type NodePatch } from '../game/bulk';
import { splitRule } from '../game/geometry';
import { modeOf } from '../game/transport';
import { valveLimit, VALVE_MAX } from '../game/valve';

/** Name der Gruppe, z. B. „Gießerei“ */
export const groupName = (g: NodeGroup) =>
  g.kind === 'source' || g.kind === 'sink' || g.kind === 'note' ? t(g.kind) : buildingName(g.building || '') || g.kind;

/** Regeln je Ausgang am Intelligenten Splitter, für einen oder mehrere zugleich */
export function SplitRules({ nodes }: { nodes: NodeEntity[] }) {
  return (
    <div className="field"><label title={t('smartHint')}>{t('splitRules')}</label>
      <div className="grid3">
        {([1, 2, 3] as const).map((port) => {
          const c = common(nodes, (n) => splitRule(n, port));
          return (
            <label key={port} className="small">{t(port === 1 ? 'front' : port === 2 ? 'left' : 'right')}
              <select disabled={doc.readOnly} value={c.value ?? ''} onChange={(e) => patchNodes(doc, nodes, withRule(port, e.target.value as SplitRule))}>
                {c.mixed && <option value="" disabled>{t('mixed')}</option>}
                <option value="any">{t('ruleAny')}</option>
                <option value="overflow">{t('ruleOverflow')}</option>
                <option value="none">{t('ruleNone')}</option>
              </select>
            </label>
          );
        })}
      </div>
      <div className="muted small">{t('smartHint')}</div>
    </div>
  );
}

/** Reinheit des Vorkommens, für eines oder mehrere zugleich */
export function Purity({ nodes }: { nodes: NodeEntity[] }) {
  const c = common(nodes, (n) => n.purity || 'normal');
  return (
    <div className="field"><label>{t('purity')}{c.mixed && ` · ${t('mixed')}`}</label>
      <div className="seg">{PURITY_KEYS.map((k) => (
        <button key={k} disabled={doc.readOnly} className={c.value === k ? 'on' : ''} title={k === 'variable' ? t('variableHint') : undefined} onClick={() => patchNodes(doc, nodes, { purity: k })}>{t(k)}</button>
      ))}</div>
      {c.value === 'variable' && <div className="muted small">{t('variableHint')}</div>}
    </div>
  );
}

function BulkCheck({ nodes, k, label, hint }: { nodes: NodeEntity[]; k: 'pull' | 'take'; label: string; hint: string }) {
  const c = common(nodes, (n) => !!n[k]);
  return (
    <label className="check" title={hint}>
      <input type="checkbox" disabled={doc.readOnly} checked={!!c.value} ref={(el) => { if (el) el.indeterminate = c.mixed; }}
        onChange={() => patchNodes(doc, nodes, { [k]: c.value ? undefined : true })} /> {label}
    </label>
  );
}

/** Einstellungen, die alle Gebäude der Gruppe haben. Leeres Feld „Verschieden“ = noch unterschiedlich, eine Eingabe gilt für alle. */
function GroupFields({ g, onKey }: { g: NodeGroup; onKey(key: string): void }) {
  const ns = g.nodes, ro = doc.readOnly, set = doc.settings(), ms = worldMilestones(doc);
  const b = g.building || '', def = BUILDINGS[b];
  const put = (patch: NodePatch) => patchNodes(doc, ns, patch);
  const item = common(ns, (n) => n.item);
  const clock = common(ns, (n) => +((n.clock ?? 1) * 100).toFixed(4));
  const hasClock = g.kind === 'machine' || g.kind === 'extractor' || g.kind === 'pressurizer' || (g.kind === 'generator' && !!def?.fuel?.length);
  const shards = clock.value !== undefined ? shardsFor(clock.value / 100) : 0;
  const mixedOr = (c: { mixed: boolean }, s?: string) => (c.mixed ? t('mixed') : s);
  /** Bei verschiedenen Werten: was wie oft vorkommt */
  const spread = (get: (n: NodeEntity) => string | undefined, name: (id: string) => string, none: string): ReactNode => {
    const all = tally(ns, get);
    return all.length > 1 && <div className="muted small">{all.slice(0, 4).map(([id, c]) => `${c}× ${id ? name(id) : none}`).join(' · ')}{all.length > 4 && ' · …'}</div>;
  };
  const itemField = (label: string, options: ReturnType<typeof itemOptions>) => (
    <div className="field"><label>{label}</label>
      <Picker disabled={ro} value={item.value} placeholder={mixedOr(item)} options={options} onChange={(it) => put({ item: it })} />
      {spread((n) => n.item, itemName, '–')}
    </div>
  );
  const recipe = common(ns, (n) => n.recipe), sloops = common(ns, (n) => n.sloops || 0), rate = common(ns, (n) => n.rate || 0);
  const mode = common(ns, modeOf), limit = common(ns, valveLimit), label = common(ns, (n) => n.label || '');
  return (
    <>
      {g.kind === 'machine' && (
        <div className="field"><label>{t('recipe')}</label>
          <Picker disabled={ro} value={recipe.value} placeholder={mixedOr(recipe, t('chooseRecipe'))} options={buildingRecipeOptions(b, unlockSet(set), ms, recipe.value)} onChange={(r) => put({ recipe: r })} />
          {spread((n) => n.recipe, recipeName, t('simOff'))}
        </div>
      )}
      {g.kind === 'extractor' && <>
        <div className="field"><label>{t('building')}</label>
          <Picker disabled={ro} value={b} options={extractorOptions(ms)} onChange={(to) => { put(withExtractor(to)); onKey(extractorKey(to)); }} />
        </div>
        {itemField(t('node'), resourceOptions(b))}
        {!def?.noPurity && <Purity nodes={ns} />}
      </>}
      {g.kind === 'generator' && (def?.fuel?.length ? itemField(t('fuel'), fuelOptions(b)) : <Purity nodes={ns} />)}
      {(g.kind === 'source' || g.kind === 'sink') && <>
        {itemField(t('item'), itemOptions(true))}
        <div className="field"><label>{g.kind === 'sink' ? t('sinkRate') : `${t('rate')} (0 = ${t('unlimited')})`}</label>
          <NumberField disabled={ro} value={rate.value} placeholder={mixedOr(rate)} min={0} onCommit={(v) => put({ rate: v })} />
        </div>
        {g.kind === 'sink' ? <BulkCheck nodes={ns} k="pull" label={t('pull')} hint={t('pullHint')} /> : <BulkCheck nodes={ns} k="take" label={t('take')} hint={t('takeHint')} />}
      </>}
      {g.kind === 'splitter' && <SplitRules nodes={ns} />}
      {g.kind === 'station' && (
        <div className="field"><label>{t('stationMode')}{mode.mixed && ` · ${t('mixed')}`}</label>
          <div className="seg">{(['load', 'unload'] as const).map((m) => (
            <button key={m} disabled={ro} className={mode.value === m ? 'on' : ''} onClick={() => put({ mode: m })}>{m === 'load' ? '⬆ ' : '⬇ '}{t(m)}</button>
          ))}</div>
        </div>
      )}
      {g.kind === 'valve' && (
        <div className="field"><label>{t('valveLimit')}</label>
          <NumberField disabled={ro} value={limit.value} placeholder={mixedOr(limit)} min={0} max={VALVE_MAX} suffix="m³/min" onCommit={(v) => put({ limit: v >= VALVE_MAX ? undefined : v })} />
        </div>
      )}
      {(g.kind === 'storage' || g.kind === 'tank') && (
        <div className="field"><label>{t('sign')}</label>
          <input key={String(label.value)} disabled={ro} defaultValue={label.value || ''} placeholder={mixedOr(label, t('signHint'))}
            onBlur={(e) => { if (e.target.value !== (label.value || '')) put({ label: e.target.value || undefined }); }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        </div>
      )}
      {hasClock && (
        <div className="grid2">
          <div className="field"><label>{t('clock')}</label>
            <NumberField disabled={ro} value={clock.value} placeholder={mixedOr(clock)} min={1} max={250} suffix={shards ? `${shards} ◆` : undefined} onCommit={(v) => put({ clock: v / 100 })} />
          </div>
          {g.kind === 'machine' && def?.sl > 0 && (
            <div className="field"><label>{t('sloops')} (max {def.sl})</label>
              <NumberField disabled={ro} value={sloops.value} placeholder={mixedOr(sloops)} min={0} max={def.sl} step={1} onCommit={(v) => put({ sloops: Math.round(v) })} />
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** Mehrere Gebäude bearbeiten: eine Art direkt, sonst je Gebäudeart eine aufklappbare Zeile */
export function BulkEdit({ groups }: { groups: NodeGroup[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (groups.length === 1) return groups[0].editable ? <GroupFields key={groups[0].key} g={groups[0]} onKey={setOpen} /> : null;
  return (
    <>
      <h4>{t('editByType')}</h4>
      <div className="bulk">
        {groups.map((g) => {
          const on = g.editable && open === g.key;
          return (
            <div key={g.key} className={'bulk-g' + (on ? ' on' : '')}>
              <div className="bulk-h">
                <button className="bulk-t" disabled={!g.editable} aria-expanded={g.editable ? on : undefined} onClick={() => setOpen(on ? null : g.key)}>
                  <b>{g.nodes.length}×</b><ItemIcon id={g.building} /><span className="grow">{groupName(g)}</span>{g.editable && <i className="bulk-c">{on ? '▾' : '▸'}</i>}
                </button>
                <button className="icon" title={t('selectOnly')} aria-label={t('selectOnly')} onClick={() => useUI.getState().select(g.nodes.map((n) => n.id))}><Icon name="target" /></button>
              </div>
              {on && <div className="bulk-f"><GroupFields g={g} onKey={setOpen} /></div>}
            </div>
          );
        })}
      </div>
    </>
  );
}
