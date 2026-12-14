/**
 * The building workshop window: nine variations drawn from above. What is set to *Any* differs between them, what is
 * picked stays; click one and place it where the camera looks.
 */
import { Vector2 } from 'three';
import type { Editor } from '../editor.ts';
import { h, toast } from '../ui/dom.ts';
import { FINISHES, PLANS, PURPOSES, SHAPES, SIZES, WALL, planBuilding, roll, type Design, type Finish, type Plan, type Purpose, type RoomPlan, type Shape } from './design.ts';
import { addBuilding } from './build.ts';

const STORE = 'she_workshop';
interface Settings { shape: Shape | 'any'; plan: RoomPlan | 'any'; purpose: Purpose | 'any'; finish: Finish | 'any'; size: string; porch: 'any' | 'yes' | 'no'; angle: number }
const DEFAULTS: Settings = { shape: 'any', plan: 'any', purpose: 'any', finish: 'any', size: 'medium', porch: 'any', angle: 0 };

function saved(): Settings {
  try { return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Settings>) }; } catch { return { ...DEFAULTS }; }
}

/** The designs shown: what is left open differs from one to the next. */
function variations(s: Settings, seed: number): Design[] {
  const [, , w, d] = SIZES.find(([id]) => id === s.size) ?? SIZES[1];
  const pick = <T,>(list: readonly (readonly [T, ...unknown[]])[], i: number, salt: number): T => list[(i + Math.floor(roll(seed, salt) * list.length)) % list.length][0];
  return Array.from({ length: 9 }, (_, i) => ({
    shape: s.shape === 'any' ? pick(SHAPES, i, 1) : s.shape,
    plan: s.plan === 'any' ? pick(PLANS, i + Math.floor(i / 4), 2) : s.plan,
    purpose: s.purpose === 'any' ? pick(PURPOSES, i + Math.floor(i / 3), 3) : s.purpose,
    finish: s.finish === 'any' ? pick(FINISHES, i, 4) : s.finish,
    // (Some variety of proportion within the size.)
    w: Math.round((w * (0.9 + roll(seed, i, 5) * 0.25)) / 16) * 16,
    d: Math.round((d * (0.9 + roll(seed, i, 6) * 0.2)) / 16) * 16,
    porch: s.porch === 'any' ? roll(seed, i, 7) < 0.5 : s.porch === 'yes',
    seed: Math.floor(roll(seed, i, 8) * 1e6),
  }));
}

const FLOOR: Record<Finish, string> = { plaster: '#8a6f4e', wood: '#7a5a3a', brick: '#86604a', concrete: '#77776f', metal: '#5e666a' };

/** A plan from above: floor, black walls with their ways in, things, lamps. `half` is what the picture's half width shows. */
function draw(canvas: HTMLCanvasElement, plan: Plan, finish: Finish, half: number): void {
  const c = canvas.getContext('2d')!, s = canvas.width, k = s / 2 / half;
  const to = (x: number, y: number): [number, number] => [s / 2 + x * k, s / 2 - y * k];
  const rect = (x0: number, y0: number, x1: number, y1: number, fill: string) => { const [a, b] = to(x0, y1), [e, f] = to(x1, y0); c.fillStyle = fill; c.fillRect(a, b, e - a, f - b); };
  c.fillStyle = '#3d4433'; c.fillRect(0, 0, s, s);
  if (plan.porch) rect(...plan.porch, '#9a7b52');
  for (const b of plan.blocks) rect(...b, FLOOR[finish]);
  for (const p of plan.props) { const [x, y] = to(p.x, p.y); c.fillStyle = '#d8c79a'; c.fillRect(x - 24 * k, y - 24 * k, 48 * k, 48 * k); }
  c.strokeStyle = '#000'; c.lineCap = 'butt';
  for (const w of plan.walls) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    const at = (d: number): [number, number] => to(w.a[0] + ((w.b[0] - w.a[0]) * d) / len, w.a[1] + ((w.b[1] - w.a[1]) * d) / len);
    c.lineWidth = Math.max(3, WALL * 1.4 * k);
    c.beginPath();
    let done = -WALL / 2;
    for (const o of w.openings.filter((q) => q.z0 === 0).sort((p, q) => p.from - q.from)) { c.moveTo(...at(done)); c.lineTo(...at(o.from)); done = o.to; }
    c.moveTo(...at(done)); c.lineTo(...at(len + WALL / 2));
    c.stroke();
    // Windows: a pale slit.
    c.strokeStyle = '#9fc3d8'; c.lineWidth = 2;
    for (const o of w.openings.filter((q) => q.z0 > 0)) { c.beginPath(); c.moveTo(...at(o.from)); c.lineTo(...at(o.to)); c.stroke(); }
    c.strokeStyle = '#000';
  }
  for (const [x, y] of plan.posts) rect(x - 16, y - 16, x + 16, y + 16, '#000');
  c.fillStyle = 'rgba(255,214,140,0.28)';
  for (const [x, y] of plan.lamps) { c.beginPath(); c.arc(...to(x, y), 70 * k, 0, 7); c.fill(); }
}

export function mountWorkshopDialog(editor: Editor): { open(): void; close(): void } {
  const backdrop = h('div.modal-backdrop', { hidden: true });
  const dialog = h('div.modal.wide.workshop');
  backdrop.append(dialog);
  document.body.append(backdrop);

  let settings = saved();
  let seed = Math.floor(Math.random() * 1e6);
  let designs: Design[] = [];
  let chosen = 0;

  const close = () => { backdrop.hidden = true; window.removeEventListener('keydown', onKey, true); };
  const onKey = (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Escape') close(); };

  const set = (patch: Partial<Settings>) => {
    settings = { ...settings, ...patch };
    try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch { /* private window */ }
    render();
  };

  /** Where the middle of the view meets something, or else the ground plane under what the camera looks at. */
  const where = (): { x: number; y: number; z: number } => {
    const ray = editor.raycaster(new Vector2(0, 0));
    const hit = editor.world.raycast(ray);
    if (hit) return { x: hit.point.x, y: hit.point.y, z: hit.point.z };
    const t = ray.ray.direction.z < -0.05 ? -ray.ray.origin.z / ray.ray.direction.z : 1024;
    const p = ray.ray.at(t, ray.ray.origin.clone());
    return { x: p.x, y: p.y, z: 0 };
  };

  const place = () => {
    const design = designs[chosen], p = where(), snap = (v: number) => Math.round(v / 16) * 16;
    const added = addBuilding(editor.doc, planBuilding(design), design, { x: snap(p.x), y: snap(p.y), z: Math.round(p.z), angle: settings.angle });
    for (const e of added) e.reload();
    editor.history.added('Place building', added.flatMap((e) => e.solids), added);
    editor.changed();
    close();
    toast(editor.container, 'Building placed where the camera looks (Ctrl+Z takes it away)');
  };

  const choice = <K extends 'shape' | 'plan' | 'purpose' | 'finish'>(title: string, key: K, list: readonly (readonly [Settings[K], string])[]) => h('div.layout-section', {}, h('b', {}, title),
    h('div.layout-row', {}, ...([['any' as Settings[K], 'Any'], ...list] as [Settings[K], string][]).map(([id, label]) => {
      const b = h('button', { onclick: () => set({ [key]: id } as Partial<Settings>) }, label);
      b.classList.toggle('active', settings[key] === id);
      return b;
    })));
  const toggles = <T extends string>(title: string, list: readonly (readonly [T, string])[], current: T, pick: (v: T) => void) => h('div.layout-section', {}, h('b', {}, title),
    h('div.layout-row', {}, ...list.map(([id, label]) => { const b = h('button', { onclick: () => pick(id) }, label); b.classList.toggle('active', current === id); return b; })));

  function render(): void {
    designs = variations(settings, seed);
    const plans = designs.map(planBuilding);
    // (All to one scale, so that sizes can be compared.)
    const half = Math.max(...plans.map((p) => Math.max(p.w, p.d) / 2 + 128));
    const cards = plans.map((plan, i) => {
      const d = designs[i];
      const canvas = h('canvas', { width: 300, height: 300 }) as HTMLCanvasElement;
      draw(canvas, plan, d.finish, half);
      const name = `${SHAPES.find((x) => x[0] === d.shape)![1]} · ${PLANS.find((x) => x[0] === d.plan)![1]} · ${PURPOSES.find((x) => x[0] === d.purpose)![1]} · ${FINISHES.find((x) => x[0] === d.finish)![1]}`;
      const card = h('button.workshop-card', { title: `${name} — ${plan.w} × ${plan.d}. Double click to place.`, onclick: () => { chosen = i; cards.forEach((q, n) => q.classList.toggle('active', n === i)); }, ondblclick: () => { chosen = i; place(); } }, canvas, h('span', {}, name));
      card.classList.toggle('active', i === chosen);
      return card;
    });
    const turn = h('input', { type: 'range', min: '0', max: '345', step: '15', value: String(settings.angle) }) as HTMLInputElement;
    const turned = h('span', {}, `Turn ${settings.angle}°`);
    turn.oninput = () => { settings.angle = Number(turn.value); turned.textContent = `Turn ${settings.angle}°`; };
    turn.onchange = () => set({ angle: Number(turn.value) });
    const again = h('button', { onclick: () => { seed++; render(); } }, '🎲 Nine more');
    const put = h('button.primary', { onclick: place, title: 'Where the middle of the view is; the front faces south before turning' }, '⬇ Place in map');
    dialog.replaceChildren(
      h('div.modal-head', {}, h('b', {}, 'Building workshop'), h('span.hint', {}, 'Pick a building, then place it where the camera looks.'), h('button', { onclick: close, 'aria-label': 'Close' }, '✕')),
      h('div.workshop-body', {},
        h('div.layout-side', {},
          choice('Shape', 'shape', SHAPES),
          choice('Rooms', 'plan', PLANS),
          choice('Used as', 'purpose', PURPOSES),
          choice('Finish', 'finish', FINISHES),
          toggles('Size', SIZES.map(([id, label]) => [id, label] as const), settings.size, (size) => set({ size })),
          toggles('Porch', [['any', 'Any'], ['yes', 'Yes'], ['no', 'No']], settings.porch, (porch) => set({ porch })),
          h('label.layout-slider', {}, turned, turn)),
        h('div.workshop-main', {}, h('div.workshop-grid', {}, ...cards), h('div.workshop-actions', {}, again, put))));
  }

  return {
    open: () => {
      backdrop.hidden = false;
      window.addEventListener('keydown', onKey, true);
      render();
    },
    close,
  };
}
