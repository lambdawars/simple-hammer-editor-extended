import type { Editor } from '../editor.ts';
import { GAME_VIEW } from '../render/gameView.ts';
import { h } from './dom.ts';

type PanDir = 'up' | 'left' | 'down' | 'right';

/**
 * On-screen pan/zoom pad for Game view. It works with clicks alone, so the game camera can still be moved in a
 * host browser pane that doesn't deliver WASD or right-drag to the page (and on touchpads without a middle button).
 */
export function mountGameControls(editor: Editor, viewport: HTMLElement): void {
  const held = new Set<PanDir>();
  let raf = 0, last = 0;

  const direction = (): [number, number] => [
    (held.has('up') ? 1 : 0) - (held.has('down') ? 1 : 0),
    (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0),
  ];
  const pan = (forward: number, right: number) => editor.panGame(forward, right);
  const nudge = (dir: PanDir) => {
    const amount = Math.max(120, editor.controls.gameDist * 0.09);
    if (dir === 'up') pan(amount, 0);
    else if (dir === 'down') pan(-amount, 0);
    else if (dir === 'left') pan(0, -amount);
    else pan(0, amount);
  };
  const frame = (now: number) => {
    raf = 0;
    if (!held.size || !editor.gameView) { last = 0; return; }
    const dt = Math.min(0.1, last ? (now - last) / 1000 : 1 / 60);
    last = now;
    let [f, r] = direction();
    if (f || r) {
      const len = Math.hypot(f, r);
      f /= len; r /= len;
      const speed = Math.max(700, editor.controls.gameDist * 1.3) * dt;
      pan(f * speed, r * speed);
    }
    raf = requestAnimationFrame(frame);
  };
  const stop = (dir: PanDir) => {
    held.delete(dir);
    if (!held.size && raf) { cancelAnimationFrame(raf); raf = 0; last = 0; }
  };
  const arrow = (dir: PanDir, glyph: string, label: string): HTMLButtonElement => {
    const btn = h('button', { title: label, 'aria-label': label }, glyph);
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      try { btn.setPointerCapture(e.pointerId); } catch { /* the pointer may be gone already */ }
      if (!held.has(dir)) {
        held.add(dir);
        nudge(dir);
        if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
      }
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(ev, () => stop(dir));
    return btn;
  };
  const zoom = (factor: number, glyph: string, label: string): HTMLButtonElement =>
    h('button', { title: label, 'aria-label': label, onclick: () => editor.zoomGame(factor) }, glyph);

  const pad = h('div.game-pad', { hidden: true, role: 'group', 'aria-label': 'Game view camera' },
    h('div.game-pad-arrows', {},
      arrow('up', '↑', 'Pan forward (W)'),
      arrow('left', '←', 'Pan left (A)'),
      arrow('down', '↓', 'Pan back (S)'),
      arrow('right', '→', 'Pan right (D)')),
    h('div.game-pad-zoom', {},
      zoom(1 / GAME_VIEW.zoomStep, '+', 'Zoom in (wheel up)'),
      zoom(GAME_VIEW.zoomStep, '−', 'Zoom out (wheel down)')));

  const sync = () => {
    const show = editor.layout === 'game';
    pad.hidden = !show;
    if (!show) {
      held.clear();
      if (raf) { cancelAnimationFrame(raf); raf = 0; last = 0; }
    }
  };
  editor.on('view', sync);
  sync();
  viewport.append(pad);
}
