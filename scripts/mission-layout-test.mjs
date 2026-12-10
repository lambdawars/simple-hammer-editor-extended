// node --experimental-transform-types scripts/mission-layout-test.mjs [seed] [size]
import { defaultMissionOptions, planRoute, planMission, missionTerritorySettings, generateMissionLayout, describeMission } from '../src/gen/missionLayout.ts';
const o = defaultMissionOptions(); o.seed = Number(process.argv[2] ?? 1); o.size = Number(process.argv[3] ?? 96);
const areas = planRoute(o);
const plan = planMission(o, areas, missionTerritorySettings(areas));
const { sketch, mission } = generateMissionLayout(o, plan);
console.log(areas.map((a) => `${a.role}@${a.center}`).join('\n'));
console.log('lanes', plan.lanes.length, 'roads', plan.roads.length, 'markers', sketch.markers.map((m) => m.kind).join(','));
console.log(describeMission(o, plan).join('\n'));
console.log('stages', mission.stages.map((s) => `${s.id}->${s.transitions[0].to}`).join(' | '));
// Check the draft against the entities the kits would create (names only).
import { checkMission } from '../src/lw/missionCheck.ts';
const names = new Set();
for (const m of sketch.markers) if (m.params?.name) names.add(m.params.name);
console.log('marker names', [...names].join(' '));
for (const s of mission.stages) for (const t of s.transitions) { const c = t.condition; const tg = c.target; if (tg && !names.has(tg)) console.log('MISSING target', tg); }
for (const s of mission.stages) for (const a of s.actions) if (!names.has(a.target)) console.log('MISSING action target', a.target);
