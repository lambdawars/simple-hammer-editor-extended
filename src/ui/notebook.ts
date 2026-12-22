/**
 * The notebook of the briefing-room HUD, held at the bottom left of the room: its pages are the menus, the tabs along its
 * top edge switch between them. Everything on a page is written or drawn by hand in the thin blue pen of the handwriting
 * sheets; the chosen option is ringed in red pen. (The Mission creator has the same notebook built into it.)
 */
import { h } from './dom.ts';
import { PEN_INK, handWidth, handWrite, onHandReady } from '../layout/handwriting.ts';

const BASE = import.meta.env.BASE_URL;
const bookImg = (name: string, cls: string) => h(cls ? `img.${cls}` : 'img', { src: `${BASE}ui/hud/${name}`, draggable: false, alt: '' });
const PEN = PEN_INK;
/** Degrees on top of the common lean of the tabs, so that no two sit alike. */
const TAB_LEAN = [-1.1, 0.8, -0.4, 1.3, -0.7];

/** A short piece of writing in the pen hand, a little crooked and a different size each time. */
export const penLine = (text: string, ink: string = PEN, limit = 174): HTMLCanvasElement => {
  const cv = h('canvas.lbl', { width: 240, height: 72 }) as HTMLCanvasElement;
  const g = cv.getContext('2d')!;
  let seed = 0;
  for (const ch of text) seed = (seed * 31 + ch.charCodeAt(0)) % 9973;
  const tilt = ((seed % 13) - 6) * 0.011, lift = ((seed % 7) - 3) * 1.4;
  onHandReady(() => {
    let size = 44;
    while ((handWidth(text, size, ink) ?? 0) > limit && size > 18) size -= 2;
    handWrite(g, text, 120 + ((seed % 5) - 2) * 2, 30 + lift, size, ink, '', 'center', tilt);
  });
  return cv;
};

/** An icon drawn by hand with its name under it; a red pen ring goes round it while it is the chosen one. */
export const inkIcon = (name: string, title: string, label: string, on: boolean, run: () => void, mark = 'mark-ring1'): HTMLElement => {
  let seed = 0;
  for (const ch of name) seed = (seed * 31 + ch.charCodeAt(0)) % 9973;
  const b = h('button.ms-bico', { title, onclick: run },
    h('div.box', { style: { transform: `translate(${((seed % 9) - 4) * 0.12}vh, ${((seed % 5) - 2) * 0.16}vh) rotate(${((seed % 11) - 5) * 0.55}deg) scale(${0.96 + (seed % 6) * 0.015})` } },
      h('img.ico', { src: `${BASE}ui/hud/icons/${name}.png`, draggable: false, alt: '', onerror: (e: Event) => { (e.target as HTMLElement).style.visibility = 'hidden'; } }),
      on ? h('img.mk', { src: `${BASE}ui/hud/icons/${mark}.png`, draggable: false, alt: '' }) : null),
    penLine(label));
  b.classList.toggle('on', on);
  return b;
};

/** A word on the page that can be picked, with a red pen ring round it while it is the chosen one. */
export const penOpt = (text: string, on: boolean, title: string, run: () => void): HTMLElement => {
  const b = h('button.ms-bopt', { title, onclick: run }, penLine(text),
    on ? h('img.mk', { src: `${BASE}ui/hud/icons/mark-ring1.png`, draggable: false, alt: '' }) : null);
  b.classList.toggle('on', on);
  return b;
};
/** A heading: written in red marker, so that it is what the eye finds first on a page. */
export const HEAD_INK = '#a8261a';
export const penHead = (text: string): HTMLCanvasElement => { const c = penLine(text, HEAD_INK, 232); c.classList.add('head'); return c; };
export const optGrid = (cols: number, ...o: (HTMLElement | null)[]): HTMLElement =>
  h(`div.ms-bopts.c${cols}`, { style: { gridTemplateColumns: `repeat(${cols}, 1fr)` } }, ...o.filter((x): x is HTMLElement => !!x));
export const penNote = (text: string, cls = ''): HTMLElement => h(`div.ms-bnote${cls}`, {}, text);

/** A line drawn under a written field: one long stroke that wanders, then a shorter pass over part of it. */
export const penUnderline = (): HTMLCanvasElement => {
  const cv = h('canvas.ms-bline', { width: 480, height: 24 }) as HTMLCanvasElement;
  const g = cv.getContext('2d')!;
  g.strokeStyle = PEN; g.lineCap = 'round'; g.lineJoin = 'round';
  const stroke = (x0: number, x1: number, y: number, amp: number, w: number, phase: number) => {
    g.lineWidth = w; g.globalAlpha = 0.85; g.beginPath();
    for (let x = x0; x <= x1; x += 8) {
      const t = (x - x0) / (x1 - x0);
      const yy = y + Math.sin(x * 0.021 + phase) * amp + Math.sin(x * 0.07 + phase * 2) * amp * 0.35 + (t - 0.5) * 3;
      if (x === x0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
  };
  stroke(8, 470, 11, 1.8, 2.2, 0.6);
  stroke(30, 330, 13, 1.4, 1.6, 2.4);
  return cv;
};

/** A line to type on, written on in pen. */
export const penField = (value: string, placeholder: string, input: (v: string) => void, max = 40): HTMLElement => {
  const f = h('input.ms-bname', { type: 'text', value, placeholder, maxLength: max, spellcheck: false }) as HTMLInputElement;
  f.addEventListener('input', () => input(f.value));
  return h('div.ms-bnamewrap', {}, f, penUnderline());
};

/** A slider on the page, drawn by hand: the name written beside a wandering pen line, with a red pen ring at the value. */
export const penSlider = (label: string, min: number, max: number, value: number, onInput: (v: number) => void, onDone: () => void, step = 5): HTMLElement => {
  const W = 480, H = 56, X0 = 20, X1 = W - 20, Y = 30;
  const cv = h('canvas.ms-bsl', { width: W, height: H }) as HTMLCanvasElement;
  const g = cv.getContext('2d')!;
  let seed = 0;
  for (const ch of label) seed = (seed * 31 + ch.charCodeAt(0)) % 9973;
  const phase = (seed % 17) * 0.4;
  let v = Math.max(min, Math.min(max, value));
  const wander = (x: number, amp: number, ph: number) => Math.sin(x * 0.019 + ph) * amp + Math.sin(x * 0.065 + ph * 2) * amp * 0.35;
  const draw = (): void => {
    g.clearRect(0, 0, W, H);
    g.lineCap = 'round'; g.lineJoin = 'round';
    const stroke = (x0: number, x1: number, w: number, alpha: number, ph: number, amp: number) => {
      g.strokeStyle = PEN; g.lineWidth = w; g.globalAlpha = alpha; g.beginPath();
      for (let x = x0; x <= x1; x += 6) { const y = Y + wander(x, amp, ph); if (x === x0) g.moveTo(x, y); else g.lineTo(x, y); }
      g.stroke();
    };
    const hx = X0 + ((v - min) / (max - min || 1)) * (X1 - X0);
    stroke(X0, X1, 2.6, 0.9, phase, 2.2);
    // (Gone over again up to the ring, so that the value can be read at a glance.)
    stroke(X0 + 4, Math.max(X0 + 6, hx), 2.2, 0.7, phase + 1.7, 1.8);
    g.globalAlpha = 0.95; g.strokeStyle = '#a3241c'; g.lineWidth = 3.4;
    for (let pass = 0; pass < 2; pass++) {
      g.beginPath();
      const r = 14 + pass * 1.6, off = pass * 0.9;
      for (let a = 0; a <= Math.PI * 2 + 0.5; a += 0.2) {
        const rr = r + Math.sin(a * 3 + seed + pass) * 1.3;
        const x = hx + Math.cos(a + off) * rr + pass, y = Y + Math.sin(a + off) * rr * 0.92 - pass;
        if (a === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
  };
  const set = (e: PointerEvent): void => {
    const r = cv.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, ((e.clientX - r.left) / r.width * W - X0) / (X1 - X0)));
    const next = Math.max(min, Math.min(max, Math.round((min + f * (max - min)) / step) * step));
    if (next === v) return;
    v = next; draw(); onInput(v);
  };
  cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); set(e); });
  cv.addEventListener('pointermove', (e) => { if (cv.hasPointerCapture(e.pointerId)) set(e); });
  cv.addEventListener('pointerup', (e) => { if (cv.hasPointerCapture(e.pointerId)) { cv.releasePointerCapture(e.pointerId); onDone(); } });
  draw();
  return h('div.ms-bslider', {}, penLine(label), cv);
};

export type Notebook = {
  el: HTMLElement;
  /** Draws the current page again. */
  refresh(): void;
  tab: number;
  show(tab: number): void;
  /** Hides or shows a tab (a hidden one that is open gives way to the first). */
  hide(tab: number, hidden: boolean): void;
};

/** The notebook: `tabs` are the names along the top, `page` gives the content of the one that is open. */
export function createNotebook(tabs: string[], page: (tab: number) => HTMLElement[]): Notebook {
  const pageEl = h('div.ms-bpage');
  const nb: Notebook = {
    el: null as unknown as HTMLElement,
    tab: 0,
    refresh: () => pageEl.replaceChildren(...page(nb.tab)),
    show: (i) => { nb.tab = i; buttons.forEach((t, k) => t.classList.toggle('out', k === i)); nb.refresh(); },
    hide: (i, hidden) => { buttons[i].style.display = hidden ? 'none' : ''; if (hidden && nb.tab === i) nb.show(0); },
  };
  const penLabel = (g: CanvasRenderingContext2D, text: string): void => {
    onHandReady(() => {
      g.clearRect(0, 0, 90, 300);
      let size = 60;
      while ((handWidth(text, size, PEN) ?? 0) > 176 && size > 24) size -= 2;
      g.save();
      g.translate(46, 98);
      g.rotate(Math.PI / 2);
      handWrite(g, text, 0, 0, size, PEN, '', 'center', 0.02);
      g.restore();
    });
  };
  const buttons = tabs.map((name, i) => {
    const label = h('canvas', { width: 90, height: 300 }) as HTMLCanvasElement;
    const tab = h('button.ms-btab', { title: name, onclick: () => nb.show(i) }, bookImg(`tabv${(i % 5) + 1}.png`, ''), label);
    tab.style.left = `calc(9.4vh + ${i} * 4.5vh)`;
    tab.style.setProperty('--r', `${-8 + (TAB_LEAN[i] ?? 0)}deg`);
    penLabel(label.getContext('2d')!, name);
    return tab;
  });
  buttons[0].classList.add('out');
  nb.el = h('div.ms-book', {}, h('div.ms-btabs', {}, ...buttons), bookImg('notebook.png', 'ms-bk-page'), pageEl);
  nb.refresh();
  return nb;
}
