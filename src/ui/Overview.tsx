import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { STATUSES, StatusPill, statusLabel } from './factoryStatus';
import { doc } from '../model/doc';
import { OV_TABS, useOverview, type FactorySort, type ItemFilter, type LineSort, type OvTab } from '../state/overview';
import { useUI } from '../state/ui';
import { useDocRev } from './hooks';
import { issueText, t, type TKey } from '../i18n';
import { mergeRates, type GroupStats, type Rates } from '../game/calc';
import { sumCounts, worldOverview, type FactoryRow, type LineRow, type WorldOverview } from '../game/overview';
import type { Issue } from '../game/sim';
import { fmt, itemName, buildingName } from '../game/data';
import { IssueList } from './Inspector';
import { Chips, Empty, Facts, Filter, Group, OpenPlan, Part, Row, Search, Sort, StatusMark, byRate, goTab, goTodo } from './ovParts';
import { BuildSection } from './BuildSection';

/**
 * Übersicht: Die Startseite zeigt je Thema eine Kachel, die Einzelheiten stehen in eigenen Bereichen. Listen zeigen eine
 * Zeile je Eintrag, alles Weitere klappt beim Antippen auf.
 */

const TAB_LABEL: Record<OvTab, TKey> = { home: 'ovHome', factories: 'factories', lines: 'ovLines', items: 'ovItems', issues: 'issues', todos: 'tdTitle', buildings: 'machineList', build: 'ovBuild' };
const mw = (v: number) => `${fmt(v)} MW`;
const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '±') + fmt(Math.abs(v));
const allInputs = (s: GroupStats) => mergeRates({ ...s.inputs }, s.raw);

/** Rot: etwas steht oder fehlt. Gelb: es wird nur nicht alles abgenommen (wie in IssueList) */
const issueTone = (is: Issue) => (is.kind === 'unused' || is.kind === 'blocked' ? 'warn' : 'bad');

/** Nur Symbole, für die schmale Zeile am Handy */
function Icons({ rates }: { rates: Rates }) {
  const e = byRate(rates);
  return <span className="ov-icons">{e.slice(0, 5).map(([it]) => <ItemIcon key={it} id={it} />)}{e.length > 5 && <small>+{e.length - 5}</small>}</span>;
}

const Count = ({ n }: { n: number }) => (n ? <span className="ov-count">{n}</span> : null);
const TodoCount = ({ n }: { n: number }) => (n ? <span className="ov-count todo">{n}</span> : null);
const Health = ({ s }: { s: GroupStats }) => s.bottleneck ? <span className="pill bad">{t('bottleneck')}</span> : s.nodeCount ? <span className="pill good">{t('ok')}</span> : <span className="pill">–</span>;

export function Overview() {
  const rev = useDocRev();
  const tab = useOverview((s) => s.tab);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const w = useMemo(() => worldOverview(doc), [rev]);
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const page = nav.current?.closest('.page');
    if (page) page.scrollTop = 0;
    nav.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [tab]);
  return (
    <div className="overview">
      <nav className="ov-nav" ref={nav}>
        {OV_TABS.map((k) => (
          <button key={k} className={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => goTab(k)}>{t(TAB_LABEL[k])}{k === 'issues' && <Count n={w.issues} />}{k === 'todos' && <TodoCount n={w.todos} />}</button>
        ))}
      </nav>
      {tab === 'home' && <Home w={w} />}
      {tab === 'factories' && <Factories w={w} />}
      {tab === 'lines' && <Lines w={w} />}
      {tab === 'items' && <Items w={w} />}
      {tab === 'issues' && <Issues w={w} />}
      {tab === 'todos' && <TodoList w={w} />}
      {tab === 'buildings' && <Buildings w={w} />}
      {tab === 'build' && <BuildSection w={w} />}
    </div>
  );
}

// ---------- Start ----------

function Tile({ title, value, tone, sub, wide, onOpen, children }: { title: string; /** über die ganze Breite */ wide?: boolean; value: ReactNode; tone?: string; sub: ReactNode; onOpen: () => void; children?: ReactNode }) {
  return (
    <section className={'card ov-tile' + (wide ? ' wide' : '')}>
      <button className="ov-tile-head" onClick={onOpen}>
        <small>{title}<Icon name="chevR" /></small>
        <b className={tone}>{value}</b>
        <span className="muted">{sub}</span>
      </button>
      <div className="ov-tile-rows">{children}</div>
    </section>
  );
}
const TileRow = ({ icon, name, value, onClick }: { icon: ReactNode; name: string; value: ReactNode; onClick: () => void }) => <button onClick={onClick}>{icon}<span>{name}</span><em>{value}</em></button>;

const TOP = 5;
function Home({ w }: { w: WorldOverview }) {
  const bal = w.gen - w.power;
  const bad = w.factories.filter((r) => r.issues.length).sort((a, b) => b.issues.length - a.issues.length);
  const slow = w.lines.filter((r) => r.counts && r.s.bottleneck);
  const minus = w.items.filter((i) => i.net < 0).sort((a, b) => a.net - b.net), plus = w.items.filter((i) => i.net > 0).sort((a, b) => b.net - a.net);
  const todo = w.factories.filter((r) => r.todos.length).sort((a, b) => b.todos.length - a.todos.length);
  const states = STATUSES.map((s) => [s, w.factories.filter((r) => r.f.status === s).length] as const).filter(([, n]) => n);
  return (
    <>
      <div className="ov-tiles">
        <Tile title={t('power')} value={`${bal > 0 ? '+' : ''}${mw(bal)}`} tone={bal < 0 ? 'bad' : 'good'} sub={`${t('powerUse')} ${mw(w.power)} · ${t('powerGen')} ${mw(w.gen)}`} onOpen={() => goTab('factories', null, { facSort: 'power' })}>
          {w.factories.filter((r) => r.counts && r.s.power + r.s.gen > 0).sort((a, b) => b.s.power + b.s.gen - a.s.power - a.s.gen).slice(0, TOP)
            .map((r) => <TileRow key={r.f.id} icon={<StatusMark f={r.f} />} name={r.f.name} value={mw(r.s.gen - r.s.power)} onClick={() => goTab('factories', r.f.id)} />)}
          {w.trains > 0 && <TileRow icon={<ItemIcon id="Desc_Locomotive_C" />} name={t('trainsMax')} value={mw(-w.trains)} onClick={() => useUI.getState().setView('global')} />}
        </Tile>
        <Tile title={t('issues')} value={w.issues} tone={w.issues ? 'bad' : 'good'} sub={w.issues ? t('ovInFactories').replace('{n}', String(bad.length)) : t('noIssues')} onOpen={() => goTab('issues')}>
          {bad.slice(0, TOP).map((r) => <TileRow key={r.f.id} icon={<StatusMark f={r.f} />} name={r.f.name} value={r.issues.length} onClick={() => goTab('issues', null, { groups: { ['i' + r.f.id]: true } })} />)}
        </Tile>
        <Tile title={t('factories')} value={w.factories.length} sub={states.length ? states.map(([s, n]) => `${n} ${statusLabel(s)}`).join(' · ') : t('ovNoStatus')} onOpen={() => goTab('factories')}>
          {w.factories.slice(0, TOP).map((r) => <TileRow key={r.f.id} icon={<StatusMark f={r.f} />} name={r.f.name} value={<Icons rates={r.s.outputs} />} onClick={() => goTab('factories', r.f.id)} />)}
        </Tile>
        <Tile title={t('lines')} value={w.lineCount} sub={slow.length ? t('ovSlow').replace('{n}', String(slow.length)) : w.lineCount ? t('ovAllRun') : t('ovNoneBuilt')} onOpen={() => goTab('lines')}>
          {[...slow, ...w.lines.filter((r) => r.counts && !r.s.bottleneck)].slice(0, TOP)
            .map((r) => <TileRow key={r.l.id} icon={<i className="swatch" style={{ background: r.l.color }} />} name={r.l.name} value={r.s.bottleneck ? <Health s={r.s} /> : r.f.name} onClick={() => goTab('lines', r.l.id)} />)}
        </Tile>
        <Tile title={t('ovItems')} value={w.items.length} sub={`${plus.length} ${t('ovPlus')} · ${minus.length} ${t('ovMinus')}`} onOpen={() => goTab('items')}>
          {[...minus.slice(0, 3), ...plus.slice(0, TOP - Math.min(3, minus.length))]
            .map((i) => <TileRow key={i.id} icon={<ItemIcon id={i.id} />} name={itemName(i.id)} value={<span className={i.net < 0 ? 'bad' : 'good'}>{signed(i.net)}/min</span>} onClick={() => goTab('items', i.id)} />)}
        </Tile>
        <Tile title={t('machineList')} value={w.machineCount} sub={`${w.shards} ${t('shards')} · ${w.sloops} ${t('sloops')}`} onOpen={() => goTab('buildings')}>
          {w.machines.slice(0, TOP).map((m) => <TileRow key={m.id} icon={<ItemIcon id={m.id} />} name={buildingName(m.id)} value={m.n} onClick={() => goTab('buildings', m.id)} />)}
        </Tile>
        {w.todos > 0 && (
          <Tile wide title={t('tdOpen')} value={w.todos} sub={todo.length === 1 ? todo[0].f.name : t('ovInFactories').replace('{n}', String(todo.length))} onOpen={() => goTab('todos')}>
            {todo.slice(0, TOP).map((r) => <TileRow key={r.f.id} icon={<StatusMark f={r.f} />} name={r.f.name} value={r.todos.length} onClick={() => goTab('todos', null, { groups: { ['t' + r.f.id]: true } })} />)}
          </Tile>
        )}
      </div>
      <Scope w={w} />
    </>
  );
}

const Scope = ({ w }: { w: WorldOverview }) => <p className="muted small ov-scope">{w.built ? t('statsBuiltOnly').replace('{n}', String(w.built)).replace('{m}', String(w.factories.length)) : t('statsNoneBuilt')}</p>;

// ---------- Bereiche ----------

const hits = (s: string, ...names: string[]) => !s || names.some((n) => n.toLowerCase().includes(s));
const itemHits = (s: string, g: GroupStats) => !!s && Object.keys(g.outputs).some((it) => itemName(it).toLowerCase().includes(s));

function Factories({ w }: { w: WorldOverview }) {
  const { q, status, facSort, set } = useOverview();
  const s = q.trim().toLowerCase();
  const stOf = (r: FactoryRow) => r.f.status ?? 'none';
  const opts = [['all', t('all'), w.factories.length], ...STATUSES.map((x) => [x, statusLabel(x), w.factories.filter((r) => stOf(r) === x).length]), ['none', t('ovNoStatus'), w.factories.filter((r) => stOf(r) === 'none').length]] as [string, string, number][];
  const rows = w.factories.filter((r) => (status === 'all' || stOf(r) === status) && (hits(s, r.f.name) || itemHits(s, r.s)));
  if (facSort === 'name') rows.sort((a, b) => a.f.name.localeCompare(b.f.name));
  if (facSort === 'power') rows.sort((a, b) => b.s.power + b.s.gen - a.s.power - a.s.gen);
  if (facSort === 'issues') rows.sort((a, b) => b.issues.length - a.issues.length);
  return (
    <>
      <div className="ov-tools">
        <Filter value={status} opts={opts.filter(([v, , n]) => v === 'all' || n || v === status)} onPick={(v) => set({ status: v })} />
        <Search />
        <Sort<FactorySort> value={facSort} onPick={(v) => set({ facSort: v })} opts={[['order', t('ovOrder')], ['name', t('ovByName')], ['power', t('power')], ['issues', t('issues')]]} />
      </div>
      <div className="ov-cols c-fac"><span /><span>{t('factory')}</span><span>{t('outputsLabel')}</span><span className="num">{t('powerUse')}</span><span className="num">{t('powerGen')}</span><span>{t('issues')}</span></div>
      {rows.map((r) => (
        <Row key={r.f.id} id={r.f.id} cls="c-fac" dim={!r.counts} head={<>
          <StatusMark f={r.f} />
          <span className="ov-name"><b>{r.f.name}</b><Icons rates={r.s.outputs} /></span>
          <span className="ov-pc"><Chips rates={r.s.outputs} max={3} /></span>
          <span className="num">{mw(r.s.power)}</span>
          <span className="num ov-pc">{mw(r.s.gen)}</span>
          <span className="ov-state">{r.issues.length ? <Count n={r.issues.length} /> : <Icon name="check" className="ov-ok" />}</span>
        </>}>{() => <FactoryDetail r={r} lines={w.lines.filter((l) => l.f.id === r.f.id)} />}</Row>
      ))}
      {!rows.length && <Empty>{t('ovNothing')}</Empty>}
    </>
  );
}

function FactoryDetail({ r, lines }: { r: FactoryRow; lines: LineRow[] }) {
  return (
    <>
      <Facts list={[[t('status'), r.f.status ? <StatusPill s={r.f.status} /> : t('ovNoStatus')], [t('powerUse'), mw(r.s.power)], [t('powerGen'), mw(r.s.gen)], [t('machineList'), sumCounts(r.s.machines)], [t('shards'), r.s.shards], [t('sloops'), r.s.sloops]]} />
      <Part title={t('outputsLabel')}><Chips rates={r.s.outputs} /></Part>
      <Part title={t('inputsLabel')}><Chips rates={allInputs(r.s)} /></Part>
      {lines.length > 0 && <Part title={t('lines')}><span className="chips">{lines.map(({ l }) => <button key={l.id} className="chip" onClick={() => goTab('lines', l.id)}><i className="swatch" style={{ background: l.color }} /> {l.name}</button>)}</span></Part>}
      <div className="btnrow"><OpenPlan f={r.f.id} />{r.issues.length > 0 && <button onClick={() => goTab('issues', null, { groups: { ['i' + r.f.id]: true } })}><Icon name="alert" /> {r.issues.length} {t('issues')}</button>}</div>
    </>
  );
}

/** Ab so vielen Einträgen starten die Fabrik-Gruppen eingeklappt */
const FOLD = 12;

function Lines({ w }: { w: WorldOverview }) {
  const { q, lineSort, open, set } = useOverview();
  const s = q.trim().toLowerCase();
  const rows = w.lines.filter((r) => hits(s, r.l.name, r.f.name) || itemHits(s, r.s));
  const grouped = lineSort === 'factory';
  rows.sort(lineSort === 'power' ? (a, b) => b.s.power - a.s.power : (a, b) => a.l.name.localeCompare(b.l.name));
  const row = (r: LineRow) => (
    <Row key={r.l.id} id={r.l.id} cls="c-line" dim={!r.counts} head={<>
      <i className="swatch" style={{ background: r.l.color }} />
      <span className="ov-name"><b>{r.l.name}</b>{grouped ? <Icons rates={r.s.outputs} /> : <small>{r.f.name}</small>}</span>
      <span className="ov-pc"><Chips rates={r.s.outputs} max={3} /></span>
      <span className="num">{mw(r.s.power)}</span>
      <span className="num ov-pc">{sumCounts(r.s.machines)}</span>
      <span className="ov-state"><Health s={r.s} /></span>
    </>}>{() => <>
      <Facts list={[[t('factory'), r.f.name], [t('power'), mw(r.s.power)], [t('machineList'), sumCounts(r.s.machines)]]} />
      <Part title={t('outputsLabel')}><Chips rates={r.s.outputs} /></Part>
      <Part title={t('inputsLabel')}><Chips rates={allInputs(r.s)} /></Part>
      <div className="btnrow"><OpenPlan f={r.f.id} line={r.l.id} /><button onClick={() => goTab('factories', r.f.id)}><Icon name="warehouse" /> {t('ovToFactory')}</button></div>
    </>}</Row>
  );
  return (
    <>
      <div className="ov-tools"><Search />
        <Sort<LineSort> value={lineSort} onPick={(v) => set({ lineSort: v })} opts={[['factory', t('ovByFactory')], ['name', t('ovByName')], ['power', t('power')]]} />
      </div>
      <div className="ov-cols c-line"><span /><span>{t('line')}</span><span>{t('outputsLabel')}</span><span className="num">{t('power')}</span><span className="num">{t('machineList')}</span><span>{t('status')}</span></div>
      {grouped ? w.factories.map(({ f }) => {
        const own = rows.filter((r) => r.f.id === f.id), bad = own.filter((r) => r.s.bottleneck).length;
        if (!own.length) return null;
        return <Group key={f.id} id={(s ? 's' : 'l') + f.id} f={f} open={!!s || rows.length <= FOLD || own.some((r) => r.l.id === open)} info={<>{own.length} {t(own.length === 1 ? 'ovLine' : 'ovLines')}{bad > 0 && <span className="pill bad">{bad} {t('bottleneck')}</span>}</>}>{() => own.map(row)}</Group>;
      }) : rows.map(row)}
      {!rows.length && <Empty>{w.lines.length ? t('ovNothing') : t('noLines')}</Empty>}
    </>
  );
}

function Items({ w }: { w: WorldOverview }) {
  const { q, itemFilter, set } = useOverview();
  const s = q.trim().toLowerCase();
  const test: Record<ItemFilter, (i: (typeof w.items)[number]) => boolean> = { all: () => true, plus: (i) => i.net > 0, minus: (i) => i.net < 0, raw: (i) => i.raw > 0 };
  const opts = ([['all', t('all')], ['plus', t('surplus')], ['minus', t('ovMinusF')], ['raw', t('ovRaw')]] as [ItemFilter, string][]).map(([v, l]) => [v, l, w.items.filter(test[v]).length] as [ItemFilter, string, number]);
  const rows = w.items.filter((i) => test[itemFilter](i) && hits(s, itemName(i.id))).sort((a, b) => itemName(a.id).localeCompare(itemName(b.id)));
  return (
    <>
      <div className="ov-tools"><Filter value={itemFilter} opts={opts} onPick={(v) => set({ itemFilter: v })} /><Search /></div>
      <div className="ov-cols c-item"><span /><span>{t('item')}</span><span className="num">{t('produced')}</span><span className="num">{t('consumed')}</span><span className="num" title={t('ovNetHint')}>{t('net')}/min</span></div>
      {rows.map((i) => (
        <Row key={i.id} id={i.id} cls="c-item" head={<>
          <ItemIcon id={i.id} size={24} />
          <span className="ov-name"><b>{itemName(i.id)}</b></span>
          <span className="num ov-pc">{fmt(i.produced)}</span>
          <span className="num ov-pc">{fmt(i.consumed)}</span>
          <span className={'num ov-net ' + (i.net < 0 ? 'bad' : i.net > 0 ? 'good' : 'muted')}>{signed(i.net)}</span>
        </>}>{() => <>
          <Facts list={[[t('produced'), fmt(i.produced)], [t('consumed'), fmt(i.consumed)], [t('outputsLabel'), fmt(i.outputs)], [t('inputsLabel'), fmt(i.inputs)], [t('raw'), fmt(i.raw)]]} />
          <p className="muted small">{t('ovNetHint')}</p>
          <Part title={t('factories')}><ItemWhere w={w} id={i.id} /></Part>
        </>}</Row>
      ))}
      {!rows.length && <Empty>{t('ovNothing')}</Empty>}
      <Scope w={w} />
    </>
  );
}

/** Wo ein Item vorkommt: je Fabrik, was sie damit macht */
function ItemWhere({ w, id }: { w: WorldOverview; id: string }) {
  const keys = [['produced', 'produced'], ['consumed', 'consumed'], ['outputs', 'outputsLabel'], ['inputs', 'inputsLabel'], ['raw', 'raw']] as const;
  return (
    <div className="ov-where">
      {w.factories.filter((r) => r.counts && keys.some(([k]) => (r.s[k][id] || 0) > 1e-3)).map((r) => (
        <button key={r.f.id} onClick={() => goTab('factories', r.f.id)}><b>{r.f.name}</b><span>{keys.filter(([k]) => (r.s[k][id] || 0) > 1e-3).map(([k, l]) => `${t(l)} ${fmt(r.s[k][id])}`).join(' · ')}</span></button>
      ))}
    </div>
  );
}

function Issues({ w }: { w: WorldOverview }) {
  const bad = w.factories.filter((r) => r.issues.length);
  if (!bad.length) return <div className="okmsg"><Icon name="check" /> {t('noIssues')}</div>;
  return (
    <>
      <p className="muted small ov-hint">{t('ovIssueHint')}</p>
      {bad.map((r) => (
        <Group key={r.f.id} id={'i' + r.f.id} f={r.f} open={w.issues <= FOLD} info={<Count n={r.issues.length} />}>{() => <IssueGroups issues={r.issues} factoryId={r.f.id} />}</Group>
      ))}
    </>
  );
}

/** Offene To-dos je Fabrik; Antippen führt zur Fabrik */
function TodoList({ w }: { w: WorldOverview }) {
  if (!w.todos) return <Empty>{t('tdNone')}</Empty>;
  return (
    <>
      <p className="muted small ov-hint">{t('tdHint')}</p>
      {w.factories.filter((r) => r.todos.length).map((r) => (
        <Group key={r.f.id} id={'t' + r.f.id} f={r.f} open={w.todos <= FOLD} info={<TodoCount n={r.todos.length} />}>{() => (
          <div className="td-ov">{r.todos.map((x) => <button key={x.id} onClick={() => goTodo(x)}><span>{x.text}</span><Icon name="chevR" /></button>)}</div>
        )}</Group>
      ))}
    </>
  );
}

/** Gleichlautende Meldungen stehen einmal da, aufgeklappt jede mit ihrer Stelle im Plan */
function IssueGroups({ issues, factoryId }: { issues: Issue[]; factoryId: string }) {
  const by = new Map<string, Issue[]>();
  for (const is of issues) { const k = issueText(is, itemName, fmt); const l = by.get(k); if (l) l.push(is); else by.set(k, [is]); }
  return (
    <>
      {[...by].map(([text, l]) => l.length === 1 ? <IssueList key={text} issues={l} factoryId={factoryId} /> : (
        <details key={text} className="ov-same">
          <summary><span className={'issue ' + issueTone(l[0])}><b>{l.length}×</b> {text}</span><Icon name="chevD" /></summary>
          <IssueList issues={l} max={l.length} factoryId={factoryId} />
        </details>
      ))}
    </>
  );
}

function Buildings({ w }: { w: WorldOverview }) {
  const s = useOverview((o) => o.q).trim().toLowerCase();
  const rows = w.machines.filter((m) => hits(s, buildingName(m.id)));
  return (
    <>
      <div className="ov-tools"><Facts list={[[t('machineList'), w.machineCount], [t('shards'), w.shards], [t('sloops'), w.sloops]]} /><Search /></div>
      {rows.map((m) => (
        <Row key={m.id} id={m.id} cls="c-bld" head={<><ItemIcon id={m.id} size={24} /><span className="ov-name"><b>{buildingName(m.id)}</b></span><span className="num">{m.n}</span></>}>{() => (
          <div className="ov-where">
            {w.factories.filter((r) => r.counts && r.s.machines[m.id]).map((r) => <button key={r.f.id} onClick={() => goTab('factories', r.f.id)}><b>{r.f.name}</b><span>{r.s.machines[m.id]}</span></button>)}
          </div>
        )}</Row>
      ))}
      {!rows.length && <Empty>{t('ovNothing')}</Empty>}
      <Scope w={w} />
    </>
  );
}
