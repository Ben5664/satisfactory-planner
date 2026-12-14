import { describe, it, expect } from 'vitest';
import { solvePlan } from '../solver';
import { buildFromPlan } from '../layout';
import { computeFactory } from '../calc';
import { RECIPES } from '../data';
import type { EdgeEntity, NodeEntity } from '../../model/types';

const allAlts = new Set(Object.keys(RECIPES).filter((r) => RECIPES[r].alt));
const items = ['Desc_ModularFrameHeavy_C', 'Desc_Computer_C', 'Desc_MotorLightweight_C', 'Desc_SpaceElevatorPart_7_C', 'Desc_IronPlateReinforced_C', 'Desc_Rotor_C', 'Desc_Stator_C', 'Desc_HighSpeedConnector_C', 'Desc_SpaceElevatorPart_9_C', 'Desc_ComputerSuper_C'];

describe('Fluss eines geplanten Werks ist ausgeglichen', () => {
  for (const alts of [new Set<string>(), allAlts]) for (const item of items) {
    it(item + (alts.size ? ' (alt)' : ''), () => {
      const plan = solvePlan({ targets: [{ item, rate: 20 }], inputs: [], alts, objective: 'resources' });
      expect(plan.ok).toBe(true);
      const { nodes, edges } = buildFromPlan(plan, { factoryId: 'f', lineId: null, maxClock: 1, originX: 0, originY: 0, targets: [{ item, rate: 20 }], mineAsSource: true });
      const res = computeFactory(new Map(nodes.map((n) => [n.id, n as NodeEntity])), new Map(edges.map((e) => [e.id, e as EdgeEntity])));
      const bad = [...res.nodes.entries()].filter(([, r]) => r.eff < 0.999).map(([id, r]) => {
        const n = nodes.find((x) => x.id === id)!;
        return `${n.recipe || n.item} eff=${r.eff.toFixed(4)} got=${JSON.stringify(r.got)} need=${JSON.stringify(r.nomIn)}`;
      });
      expect(bad).toEqual([]);
      const sink = nodes.find((n) => n.kind === 'sink' && n.item === item)!;
      expect(res.nodes.get(sink.id)!.got[item]).toBeCloseTo(20, 2);
    });
  }
});
