import type { Editor } from '../editor.ts';
import { DEFAULT_FLAGS, EDGE_INFO, EDGE_KINDS, FLAG_PATTERNS, HQ_FOOTPRINTS, MAX_FLAGS, MIN_FLAGS, captureBalance, describeLength, defaultTerritorySettings, generateBattlefield, planCapturePoints, planTerritories, type BattlefieldOptions, type CapturePlan, type EdgeKind, type FlagPattern, type TerritoryPlan, type TerritorySettings } from '../gen/battlefield.ts';
import { SKETCH_CELL } from '../gen/sketch.ts';
import { h, toast } from './dom.ts';

type Pt = [number, number];
const METERS = 0.01905;
const TEAM_COLORS = ['#e0524a', '#e8a33a'];
const SNAP = 64;

/**
 * Battlefield, stage one: where the capture points and spawns go. A plan view with nothing else on it. Flags and
 * spawns drag, a flag can be locked so rerolls leave it, and a row of variants lets you compare layouts before
 * committing. "Continue" builds the rest of the layout and opens it in the Sketch dialog. Additive: nothing here
 * changes the Sketch or Generate dialogs.
 */
export function mountBattlefieldDialog(editor: Editor, onContinue: () => void, onMode?: () => void): { open(): void } {
  const backdrop = h('div.modal-backdrop', { hidden: true });
  const dialog = h('div.modal.sketch');
  backdrop.append(dialog);
  document.body.append(backdrop);
  const close = () => (backdrop.hidden = true);

  const opts: BattlefieldOptions = { preset: 'village', seed: 1, size: 128, flagCount: DEFAULT_FLAGS, pattern: 'balanced' };
  let cp: CapturePlan = planCapturePoints(opts);
  let locked = new Set<number>();
  let keepSpawns = false;
  // stage two: territories
  let stage: 1 | 2 = 1;
  let tp: TerritoryPlan | null = null;
  let st: TerritorySettings = defaultTerritorySettings(DEFAULT_FLAGS);
  let selected = -1;
  let hoverEdge: { i: number; j: number } | null = null;
  let variants: { pattern: FlagPattern; seed: number; cp: CapturePlan }[] = [];
  const undo: string[] = [];
  const snapshot = () => { undo.push(JSON.stringify({ opts, cp, locked: [...locked] })); if (undo.length > 60) undo.shift(); };

  const tabs = h('div.seg', { style: { flex: '0 0 auto', margin: '0 12px' } });
  const headHint = h('span.hint', { style: { flex: '1' } });
  const canvas = h('canvas.sketch-canvas') as HTMLCanvasElement;
  canvas.style.cursor = 'grab';
  const wrap = h('div.sketch-canvas-wrap', {}, canvas);
  const side = h('div.sketch-side');
  const variantBox = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' } });
  const readout = h('div.hint');
  dialog.append(
    h('div.modal-head', {}, h('h2', {}, 'Battlefield'), tabs,
      headHint,
      ...(onMode ? [h('button', { onclick: () => { close(); onMode(); }, title: 'Plan a singleplayer mission instead: a route of areas with jobs, enemy lanes and a draft mission flow' }, '🎯 Singleplayer')] : []),
      h('button', { onclick: close }, '✕')),
    h('div', { style: { display: 'flex', gap: '12px', flex: '1', minHeight: '0' } }, wrap, side),
  );

  const half = () => (opts.size * SKETCH_CELL) / 2;

  /** Draws a plan into any canvas: flags tinted by the nearer spawn, gold where the teams are about equally far. */
  const draw = (c: HTMLCanvasElement, plan: CapturePlan, lockedSet: Set<number>, px: number, detail: boolean, under?: (g: CanvasRenderingContext2D, X: (x: number) => number, Y: (y: number) => number, k: number) => void) => {
    c.width = c.height = px;
    const g = c.getContext('2d')!;
    const hf = half(), k = px / (hf * 2);
    const X = (x: number) => (x + hf) * k, Y = (y: number) => px - (y + hf) * k;
    g.fillStyle = '#26301f'; g.fillRect(0, 0, px, px);
    if (detail) {
      g.strokeStyle = '#ffffff10'; g.lineWidth = 1;
      const step = 50 / METERS; // a grid line every 50 m
      for (let v = -Math.floor(hf / step) * step; v <= hf; v += step) { g.beginPath(); g.moveTo(X(v), 0); g.lineTo(X(v), px); g.moveTo(0, Y(v)); g.lineTo(px, Y(v)); g.stroke(); }
    }
    if (detail) {
      // a scale bar: 50 m and 100 m
      const bar = (50 / METERS) * k, y0 = px - 18;
      g.fillStyle = '#fff'; g.fillRect(14, y0, bar * 2, 3); g.fillRect(14, y0 - 4, 2, 11); g.fillRect(14 + bar, y0 - 3, 2, 9); g.fillRect(12 + bar * 2, y0 - 4, 2, 11);
      g.font = '11px sans-serif'; g.textAlign = 'left'; g.textBaseline = 'bottom';
      g.fillText('50 m', 14 + bar - 10, y0 - 6); g.fillText('100 m', 14 + bar * 2 + 4, y0 + 3);
    }
    under?.(g, X, Y, k);
    const [a, b] = plan.teams.map((t) => t.center);
    // the line where both spawns are equally far
    const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], dir: Pt = [-(b[1] - a[1]), b[0] - a[0]], L = Math.hypot(...dir) || 1;
    g.setLineDash([6, 6]); g.strokeStyle = '#ffffff40'; g.beginPath();
    g.moveTo(X(mid[0] - (dir[0] / L) * hf * 3), Y(mid[1] - (dir[1] / L) * hf * 3)); g.lineTo(X(mid[0] + (dir[0] / L) * hf * 3), Y(mid[1] + (dir[1] / L) * hf * 3)); g.stroke(); g.setLineDash([]);
    plan.teams.forEach((t, i) => {
      // the headquarters, to scale: this is what the spawn area is for
      const [hw, hd] = HQ_FOOTPRINTS[i];
      g.fillStyle = '#00000080'; g.fillRect(X(t.center[0]) - (hw * k) / 2, Y(t.center[1]) - (hd * k) / 2, hw * k, hd * k);
      g.strokeStyle = TEAM_COLORS[i]; g.lineWidth = 1.5; g.strokeRect(X(t.center[0]) - (hw * k) / 2, Y(t.center[1]) - (hd * k) / 2, hw * k, hd * k);
      if (detail) { g.fillStyle = '#fff'; g.font = 'bold 10px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('HQ', X(t.center[0]), Y(t.center[1])); }
      g.fillStyle = TEAM_COLORS[i];
      for (const s of t.slots) { const r = Math.max(2, 130 * k); g.fillRect(X(s[0]) - r, Y(s[1]) - r, r * 2, r * 2); }
      if (detail) { g.strokeStyle = TEAM_COLORS[i]; g.lineWidth = 2; g.beginPath(); g.arc(X(t.center[0]), Y(t.center[1]), 700 * k, 0, 6.3); g.stroke(); }
    });
    plan.flags.forEach((f, i) => {
      const d1 = Math.hypot(f[0] - a[0], f[1] - a[1]), d2 = Math.hypot(f[0] - b[0], f[1] - b[1]);
      const even = Math.abs(d1 - d2) / ((d1 + d2) / 2) < 0.12;
      g.fillStyle = even ? '#f0d060' : d1 < d2 ? TEAM_COLORS[0] : TEAM_COLORS[1];
      g.globalAlpha = 0.9;
      g.beginPath(); g.arc(X(f[0]), Y(f[1]), Math.max(3, 230 * k), 0, 6.3); g.fill(); g.globalAlpha = 1;
      if (lockedSet.has(i)) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
      if (detail) { g.fillStyle = '#000'; g.font = 'bold 12px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), X(f[0]), Y(f[1])); }
    });
  };

  const px = () => Math.min(wrap.clientWidth || 760, wrap.clientHeight || 760, 900);
  const nextKind = (e: EdgeKind) => EDGE_KINDS[(EDGE_KINDS.indexOf(e) + 1) % EDGE_KINDS.length];
  /** The territories under the flags: sides drawn by what marks them, so walled and open parts read at a glance. */
  const territoryLayer = (g: CanvasRenderingContext2D, X: (x: number) => number, Y: (y: number) => number, k: number) => {
    if (!tp) return;
    g.lineJoin = 'round';
    g.strokeStyle = '#a89a7c'; g.lineWidth = 2; g.globalAlpha = 0.6;
    for (const l of tp.roads) { g.beginPath(); l.forEach((p, n) => (n ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); g.stroke(); }
    g.globalAlpha = 1;
    tp.territories.forEach((t, i) => {
      g.beginPath(); t.poly.forEach((p, n) => (n ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); g.closePath();
      g.fillStyle = i === selected ? '#ffffff30' : '#ffffff12'; g.fill();
      if (i === selected) { g.strokeStyle = '#fff'; g.lineWidth = 1; g.setLineDash([2, 3]); g.stroke(); g.setLineDash([]); }
      t.poly.forEach((a, j) => {
        const b = t.poly[(j + 1) % t.poly.length], kind = t.edges[j];
        g.beginPath(); g.moveTo(X(a[0]), Y(a[1])); g.lineTo(X(b[0]), Y(b[1]));
        g.strokeStyle = EDGE_INFO[kind].color; g.lineCap = 'butt';
        if (kind === 'wall') { g.setLineDash([]); g.lineWidth = Math.max(4, 70 * k); }
        else if (kind === 'building') { g.setLineDash([]); g.lineWidth = Math.max(8, 240 * k); g.globalAlpha = 0.9; }
        else if (kind === 'rubble') { g.setLineDash([3, 5]); g.lineWidth = Math.max(4, 110 * k); }
        else { g.setLineDash([9, 7]); g.lineWidth = 2; }
        g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
        if (hoverEdge && hoverEdge.i === i && hoverEdge.j === j) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(X(a[0]), Y(a[1])); g.lineTo(X(b[0]), Y(b[1])); g.stroke(); g.setLineDash([]); }
      });
    });
  };
  const redraw = () => {
    if (stage === 2) {
      draw(canvas, cp, new Set(), Math.max(300, px() - 8), true, territoryLayer);
      canvas.style.width = canvas.style.height = `${canvas.width}px`;
      return;
    }
    draw(canvas, cp, locked, Math.max(300, px() - 8), true);
    canvas.style.width = canvas.style.height = `${canvas.width}px`;
    const bal = captureBalance(cp.teams, cp.flags);
    readout.textContent = `Map is ${describeLength(opts.size * SKETCH_CELL)} across. Balance ${(bal * 100).toFixed(1)}% apart on average (lower is more even). Gold flags are about equally far from both spawns.`;
  };

  /** One thumbnail per pattern, so the choice is between kinds of layout rather than random seeds. */
  const renderVariants = () => variantBox.replaceChildren(...variants.map((v) => {
    const c = h('canvas') as HTMLCanvasElement;
    draw(c, v.cp, new Set(), 150, false);
    c.style.cssText = `width:100%;cursor:pointer;border-radius:3px;box-shadow:0 0 0 ${v.pattern === opts.pattern ? '2px #e9952a' : '1px #000'}`;
    c.title = `${FLAG_PATTERNS[v.pattern].hint}. Balance ${(captureBalance(v.cp.teams, v.cp.flags) * 100).toFixed(1)}%`;
    c.onclick = () => { snapshot(); opts.pattern = v.pattern; opts.seed = v.seed; cp = v.cp; locked = new Set(); renderVariants(); redraw(); renderSide(); };
    return h('div', { style: { textAlign: 'center', fontSize: '11px' } }, c, FLAG_PATTERNS[v.pattern].label);
  }));
  const makeVariants = () => {
    variants = [];
    for (const pattern of Object.keys(FLAG_PATTERNS) as FlagPattern[]) {
      const seed = Math.floor(Math.random() * 1e6) + 1;
      try { variants.push({ pattern, seed, cp: planCapturePoints({ ...opts, pattern, seed }, { flags: flagsToKeep(), teams: undefined }) }); } catch { /* skip */ }
    }
    renderVariants();
  };
  const flagsToKeep = (): Pt[] => cp.flags.filter((_, i) => locked.has(i));

  const reroll = () => {
    snapshot();
    opts.seed = Math.floor(Math.random() * 1e6) + 1;
    const keepFlags = flagsToKeep();
    try { cp = planCapturePoints(opts, { flags: keepFlags.slice(0, opts.flagCount), teams: keepSpawns ? cp.teams : undefined }); } catch (e) { toast(editor.container, String((e as Error).message ?? e)); return; }
    locked = new Set(cp.flags.map((f, i) => (keepFlags.some((k) => k[0] === f[0] && k[1] === f[1]) ? i : -1)).filter((i) => i >= 0));
    redraw();
  };

  // dragging
  type Drag = { kind: 'flag'; i: number } | { kind: 'team'; i: number; from: Pt } | null;
  let drag: Drag = null;
  const worldAt = (e: PointerEvent): Pt => {
    const r = canvas.getBoundingClientRect(), hf = half();
    return [((e.clientX - r.left) / r.width) * hf * 2 - hf, hf - ((e.clientY - r.top) / r.height) * hf * 2];
  };
  const pick = (p: Pt): Drag => {
    const reach = half() * 0.03;
    const fi = cp.flags.findIndex((f) => Math.hypot(f[0] - p[0], f[1] - p[1]) < reach);
    if (fi >= 0) return { kind: 'flag', i: fi };
    const ti = cp.teams.findIndex((t) => t.slots.some((s) => Math.hypot(s[0] - p[0], s[1] - p[1]) < reach * 1.5));
    return ti >= 0 ? { kind: 'team', i: ti, from: p } : null;
  };
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (stage !== 1) return;
    const d = pick(worldAt(e as PointerEvent));
    if (d?.kind === 'flag') { snapshot(); if (!locked.delete(d.i)) locked.add(d.i); redraw(); }
  });
  /** The territory side under a point of the plan, if any (within a few pixels). */
  const edgeAt = (p: Pt): { i: number; j: number } | null => {
    if (!tp) return null;
    const reach = half() * 0.018;
    let best: { i: number; j: number } | null = null, bd = reach;
    tp.territories.forEach((t, i) => t.poly.forEach((a, j) => {
      const b = t.poly[(j + 1) % t.poly.length], ab: Pt = [b[0] - a[0], b[1] - a[1]], l2 = ab[0] ** 2 + ab[1] ** 2 || 1;
      const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / l2));
      const d = Math.hypot(p[0] - (a[0] + ab[0] * u), p[1] - (a[1] + ab[1] * u));
      if (d < bd) { bd = d; best = { i, j }; }
    }));
    return best;
  };
  const territoryAt = (p: Pt) => (tp ? tp.territories.findIndex((t) => t.poly.every((a, j) => { const b = t.poly[(j + 1) % t.poly.length]; return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0; })) : -1);
  canvas.addEventListener('pointerdown', (e) => {
    if (stage === 2) {
      const p = worldAt(e), edge = edgeAt(p);
      if (edge && tp) {
        const t = tp.territories[edge.i];
        t.edges[edge.j] = nextKind(t.edges[edge.j]);
        st.overrides[`${edge.i}:${edge.j}`] = t.edges[edge.j];
        selected = edge.i;
      } else selected = territoryAt(p);
      renderSide(); redraw();
      return;
    }
    if (e.button !== 0) return;
    drag = pick(worldAt(e));
    if (drag) { snapshot(); canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (stage === 2) {
      const edge = edgeAt(worldAt(e));
      if (edge?.i !== hoverEdge?.i || edge?.j !== hoverEdge?.j) { hoverEdge = edge; canvas.style.cursor = edge ? 'pointer' : 'default'; redraw(); }
      return;
    }
    if (!drag) { canvas.style.cursor = pick(worldAt(e)) ? 'grab' : 'default'; return; }
    const p = worldAt(e), lim = half() - 200;
    const clamp = (v: number) => Math.max(-lim, Math.min(lim, v));
    if (drag.kind === 'flag') { cp.flags[drag.i] = [clamp(Math.round(p[0] / SNAP) * SNAP), clamp(Math.round(p[1] / SNAP) * SNAP)]; locked.add(drag.i); }
    else {
      const dx = p[0] - drag.from[0], dy = p[1] - drag.from[1];
      const t = cp.teams[drag.i];
      t.center = [clamp(t.center[0] + dx), clamp(t.center[1] + dy)];
      t.slots = t.slots.map((s) => [clamp(s[0] + dx), clamp(s[1] + dy)] as Pt);
      drag.from = p;
    }
    cp.balance = captureBalance(cp.teams, cp.flags);
    redraw();
  });
  const release = () => { drag = null; canvas.style.cursor = 'grab'; };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  dialog.tabIndex = -1;
  dialog.addEventListener('keydown', (e) => {
    if (stage === 1 && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      const last = undo.pop();
      if (last) { const st = JSON.parse(last); Object.assign(opts, st.opts); cp = st.cp; locked = new Set(st.locked); redraw(); }
      e.preventDefault();
    }
  });

  const seg = <T extends string | number>(list: [T, string][], get: () => T, set: (v: T) => void) => {
    const row = h('div.seg');
    const paint = () => row.replaceChildren(...list.map(([v, label]) => h((get() === v ? 'button.active' : 'button') as 'button', { onclick: () => { set(v); paint(); } }, label)));
    paint();
    return row;
  };

  const renderPointsSide = () => side.replaceChildren(
    h('div.section', {}, h('h3', {}, 'Map size'),
      seg([[64, 'Small'], [96, 'Medium'], [128, 'Large']] as [number, string][], () => opts.size, (v) => { snapshot(); opts.size = v; locked = new Set(); cp = planCapturePoints(opts); redraw(); renderSide(); makeVariants(); }),
      h('p.hint', {}, `${describeLength(opts.size * SKETCH_CELL)} across (${opts.size * SKETCH_CELL} units). The dark boxes are the two headquarters at their real size; the grid lines are 50 m apart. Large is the scale of the shipped maps, though they use only part of it.`)),
    h('div.section', {}, h('h3', {}, 'Capture points'),
      h('div.row', {}, h('label', {}, 'Flags'), (() => {
        const i = h('input', { type: 'number', min: MIN_FLAGS, max: MAX_FLAGS, value: opts.flagCount }) as HTMLInputElement;
        i.addEventListener('change', () => {
          snapshot();
          opts.flagCount = Math.max(MIN_FLAGS, Math.min(MAX_FLAGS, parseInt(i.value, 10) || DEFAULT_FLAGS));
          i.value = String(opts.flagCount);
          const keepFlags = flagsToKeep().slice(0, opts.flagCount);
          try { cp = planCapturePoints(opts, { flags: keepFlags, teams: cp.teams }); } catch (e) { toast(editor.container, String((e as Error).message ?? e)); return; }
          locked = new Set(cp.flags.map((f, j) => (keepFlags.some((k) => k[0] === f[0] && k[1] === f[1]) ? j : -1)).filter((j) => j >= 0));
          redraw(); makeVariants();
        });
        return i;
      })(), h('span.muted', {}, `${MIN_FLAGS} to ${MAX_FLAGS}`)),
      h('div.row', {}, h('button.primary', { onclick: reroll }, '🎲 Reroll flags'), h('button', { onclick: () => { snapshot(); locked = new Set(); redraw(); } }, 'Unlock all')),
      h('div.row', {}, h('label', {}, 'Keep spawns'), (() => { const c = h('input', { type: 'checkbox' }) as HTMLInputElement; c.checked = keepSpawns; c.onchange = () => (keepSpawns = c.checked); return c; })()),
      readout),
    h('div.section', {}, h('h3', {}, 'Pattern'),
      h('p.hint', {}, `${FLAG_PATTERNS[opts.pattern ?? 'balanced'].hint}. Click a thumbnail to use it; locked flags stay put in all of them.`),
      variantBox, h('button', { onclick: makeVariants }, 'Redraw thumbnails')),
    h('div.section', {}, h('h3', {}, 'Next'),
      h('p.hint', {}, 'Keeps these flags exactly where they are and builds a territory round each one: shapes, walls, gates and open sides.'),
      h('button.primary.big', { onclick: () => toStage(2) }, 'Continue to territories →')),
  );
  let pit = false;

  const regionStats = (i: number) => {
    const poly = tp!.territories[i].poly, xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1]);
    return `${Math.round((Math.max(...xs) - Math.min(...xs)) * METERS)} × ${Math.round((Math.max(...ys) - Math.min(...ys)) * METERS)} m`;
  };
  const replan = () => { try { tp = planTerritories(opts, cp, st); } catch (e) { toast(editor.container, String((e as Error).message ?? e)); } renderSide(); redraw(); };
  const forget = (i: number) => { for (const key of Object.keys(st.overrides)) if (key.startsWith(`${i}:`)) delete st.overrides[key]; };
  const randomSeed = () => Math.floor(Math.random() * 1e6) + 1;
  const renderTerritorySide = () => {
    const counts: Record<string, number> = {};
    tp?.territories.forEach((t) => t.edges.forEach((e) => (counts[e] = (counts[e] ?? 0) + 1)));
    const sel = selected >= 0 && tp ? selected : -1;
    side.replaceChildren(
      h('div.section', {}, h('h3', {}, 'Sides'),
        h('p.hint', {}, 'Click a side on the plan to change it: wall, buildings, rubble, open. Gates sit where roads come in.'),
        ...EDGE_KINDS.map((k) => h('div.row', {}, h('span', { style: { display: 'inline-block', width: '22px', height: '8px', background: EDGE_INFO[k].color, borderRadius: '2px', marginRight: '8px' } }), h('label', {}, EDGE_INFO[k].label), h('span.muted', {}, String(counts[k] ?? 0))))),
      h('div.section', {}, h('h3', {}, 'Enclosure'),
        h('p.hint', {}, 'How much of each territory is closed in. Sides you changed by hand stay as set.'),
        (() => {
          const r = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: st.enclosure }) as HTMLInputElement;
          r.addEventListener('change', () => { st.enclosure = Number(r.value); replan(); });
          return r;
        })(),
        h('button', { onclick: () => { st.seeds = st.seeds.map(randomSeed); st.overrides = {}; replan(); } }, '🎲 Reroll all shapes')),
      h('div.section', {}, h('h3', {}, sel >= 0 ? `Territory ${sel + 1}` : 'Territory'),
        sel < 0 ? h('p.hint', {}, 'Click inside a territory to select it.') : h('div', {},
          h('p.hint', {}, `About ${regionStats(sel)}. Sides: ${tp!.territories[sel].edges.map((e) => EDGE_INFO[e].label.split(' ')[0].toLowerCase()).join(', ')}.`),
          h('div.row', {},
            h('button', { onclick: () => { st.seeds[sel] = randomSeed(); forget(sel); replan(); } }, '🎲 Reshape'),
            h('button', { onclick: () => { st.scales[sel] = Math.max(0.4, st.scales[sel] * 0.85); forget(sel); replan(); } }, 'Smaller'),
            h('button', { onclick: () => { st.scales[sel] = Math.min(2.5, st.scales[sel] * 1.18); forget(sel); replan(); } }, 'Larger')))),
      h('div.section', {}, h('h3', {}, 'Next'),
        h('div.row', {}, h('label', {}, 'Central pit'), (() => { const c = h('input', { type: 'checkbox' }) as HTMLInputElement; c.checked = pit; c.onchange = () => (pit = c.checked); return c; })()),
        h('p.hint', {}, 'Opens the result in the Sketch dialog, where theme and details are chosen.'),
        h('div.row', {}, h('button', { onclick: () => toStage(1) }, '← Capture points'),
          h('button.primary', { onclick: () => {
            if (!tp) return;
            if (editor.dirty && !confirm('Replace the sketch in the editor with this layout?')) return;
            try { editor.sketch = generateBattlefield({ ...opts, pit }, cp, tp).sketch; } catch (e) { toast(editor.container, String((e as Error).message ?? e)); return; }
            close(); onContinue();
          } }, 'Continue to sketch →'))),
    );
  };
  const renderSide = () => { if (stage === 1) renderPointsSide(); else renderTerritorySide(); renderTabs(); };
  const renderTabs = () => {
    tabs.replaceChildren(
      h((stage === 1 ? 'button.active' : 'button') as 'button', { onclick: () => toStage(1) }, '1  Capture points'),
      h((stage === 2 ? 'button.active' : 'button') as 'button', { onclick: () => toStage(2) }, '2  Territories'),
      h('button', { disabled: true, title: 'Planned' }, '3  Between'),
      h('button', { disabled: true, title: 'Planned' }, '4  Theme'));
    headHint.textContent = stage === 1 ? 'Drag flags and spawns. Right-click a flag to lock it. Ctrl+Z undoes.' : 'Flags stay where you put them. Click a side to change what marks it.';
  };
  const toStage = (n: 1 | 2) => {
    if (n === stage) return;
    stage = n;
    if (n === 2) {
      if (st.seeds.length !== cp.flags.length) st = defaultTerritorySettings(cp.flags.length);
      selected = -1; hoverEdge = null;
      try { tp = planTerritories(opts, cp, st); } catch (e) { toast(editor.container, String((e as Error).message ?? e)); stage = 1; return; }
      canvas.style.cursor = 'default';
    } else canvas.style.cursor = 'grab';
    renderSide(); redraw();
  };

  return {
    open() {
      backdrop.hidden = false;
      stage = 1;
      renderSide();
      requestAnimationFrame(() => { redraw(); if (!variants.length) makeVariants(); });
      dialog.focus();
    },
  };
}
