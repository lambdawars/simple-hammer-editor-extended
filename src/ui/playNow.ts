import type { Editor } from '../editor.ts';
import { compileCurrent, launchMap } from './compileDialog.ts';
import { h, toast } from './dom.ts';

type StepState = 'wait' | 'run' | 'done' | 'fail';
const MARK: Record<StepState, string> = { wait: '○', run: '◔', done: '✓', fail: '✕' };

/**
 * One click from a layout to a running game: builds the 3D map from the sketch the layout tool made, compiles it with the
 * normal compile (vbsp, vvis, vrad and the navmesh, as "Compile & test" does) and launches the game on it. A small panel
 * shows the three steps and the tool messages that matter; the compile itself runs on the dev server and can't be
 * cancelled, so closing the panel only hides it.
 */
export function mountPlayNow(editor: Editor, generate: () => void): { run(o?: { skipGenerate?: boolean }): Promise<void> } {
  const backdrop = h('div.modal-backdrop', { hidden: true });
  const dialog = h('div.modal', { style: { width: '560px', maxWidth: '92vw' } });
  backdrop.append(dialog);
  document.body.append(backdrop);
  const close = () => (backdrop.hidden = true);
  let busy = false;

  const steps: { label: string; state: StepState; note: string }[] = [
    { label: 'Build the 3D map from the layout', state: 'wait', note: '' },
    { label: 'Compile (geometry, visibility, lighting, navigation)', state: 'wait', note: '' },
    { label: 'Launch the game', state: 'wait', note: '' },
  ];
  const lines: string[] = [];
  let started = 0, error = '';
  /** The last messages of the compile tools whatever their kind, shown if it fails. */
  const tail: string[] = [];

  const draw = () => {
    const secs = started ? Math.round((performance.now() - started) / 1000) : 0;
    dialog.replaceChildren(
      h('div.modal-head', {}, h('b', {}, '▶ Build and play'), h('span.hint', { style: { flex: '1' } }, busy ? 'Working: ' + secs + ' s' : error ? 'Stopped' : steps.every((s) => s.state === 'done') ? 'Done' : ''),
        h('button', { onclick: close }, busy ? 'Hide' : '✕')),
      h('div', { style: { padding: '8px 14px' } },
        ...steps.map((s) => h('div', { style: { display: 'flex', gap: '8px', padding: '4px 0', opacity: s.state === 'wait' ? '0.5' : '1' } },
          h('span', { style: { width: '16px', textAlign: 'center', color: s.state === 'fail' ? '#ff8a7a' : s.state === 'done' ? '#7fe08a' : '#ffd070' } }, MARK[s.state]),
          h('span', { style: { flex: '1' } }, s.label, s.note ? h('span.muted', {}, '  ' + s.note) : null))),
        error ? h('p', { style: { color: '#ff8a7a', fontSize: '12px' } }, error) : null,
        lines.length ? h('div', { style: { marginTop: '8px', padding: '6px 8px', background: '#00000055', borderRadius: '4px', font: '11px/1.5 monospace', maxHeight: '150px', overflow: 'auto' } }, ...lines.slice(-10).map((l) => h('div', {}, l))) : null,
        h('p.hint', {}, 'The map is installed into the game folder under its own name (sp_untitled unless you named it) and replaces an earlier build of that name. Use Compile & test for the checks and options.')));
  };

  const set = (i: number, state: StepState, note = '') => { steps[i].state = state; steps[i].note = note; draw(); };

  async function run(o?: { skipGenerate?: boolean }): Promise<void> {
    if (busy) { backdrop.hidden = false; draw(); return; }
    busy = true; error = ''; lines.length = 0; started = performance.now();
    for (const s of steps) { s.state = 'wait'; s.note = ''; }
    backdrop.hidden = false;
    draw();
    const tick = window.setInterval(() => { if (busy) draw(); }, 1000);
    try {
      set(0, 'run');
      // a mission put on the open map has no sketch to build from: the map is what it is
      if (!o?.skipGenerate) generate();
      const name = editor.mapName.replace(/\.vmf$/i, '').toLowerCase();
      set(0, 'done', name + ' · ' + editor.doc.allSolids().length + ' brushes, ' + editor.doc.entities.length + ' entities');

      set(1, 'run');
      const outcome = await compileCurrent(editor, { name, quality: 'fast', navmesh: true }, (kind, text) => {
        const t = text.trim();
        // the game's Python start-up prints a FileNotFoundError for each missing __pycache__ file: harmless, and it buries the rest
        if (t.includes('__pycache__')) return;
        if (t) { tail.push(t.slice(0, 160)); if (tail.length > 40) tail.shift(); }
        if (kind === 'step' || kind === 'warn' || kind === 'error' || /error|warning|leak/i.test(t)) { lines.push((kind === 'step' ? '' : kind + ': ') + t.slice(0, 160)); draw(); }
      });
      if (!outcome || !outcome.ok) {
        set(1, 'fail');
        // the lines that explain it: limits, missing files, crashes
        const why = tail.filter((l) => /MAX_MAP|too many|exceed|limit|not found|crash|failed|error/i.test(l) && !/material "|Material not found|Error loading studio model/i.test(l)).slice(-4);
        if (why.length) lines.push('Why:', ...why);
        error = 'The compile failed' + (why.some((l) => /MAX_MAP_BRUSH|too many/i.test(l)) ? ': the map is too big for the engine. Fewer buildings between the areas, a lower detail or a smaller map will fix it.' : why.some((l) => /vrad/i.test(l)) ? ': the lighting step failed, which large maps can do. A smaller map or fewer buildings usually helps.' : '. Run Compile & test for the checks and the full log.');
        return;
      }
      set(1, 'done', Math.round(outcome.seconds) + ' s' + (outcome.leaked ? ' · the map leaks (visibility was skipped)' : ''));

      set(2, 'run');
      if (!(await launchMap(name))) { set(2, 'fail'); error = 'The game could not be started: check the Lambda Wars install in the editor config.'; return; }
      set(2, 'done', 'it takes a moment to load');
      toast(editor.container, 'Launched ' + name + ' in Lambda Wars');
    } catch (e) {
      const at = steps.findIndex((s) => s.state === 'run');
      if (at >= 0) steps[at].state = 'fail';
      error = String((e as Error).message ?? e);
    } finally {
      window.clearInterval(tick);
      busy = false;
      draw();
    }
  }

  return { run };
}
