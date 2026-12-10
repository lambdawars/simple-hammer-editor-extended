import { Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import { cameraShots, simulateShot } from '../lw/cinematics.ts';
import { BEATS, type Scene, type SceneBeat } from '../lw/mission.ts';
import { runScene, type SceneHost } from '../lw/sceneRunner.ts';
import { audio } from '../audio/engine.ts';
import { soundPath } from '../audio/localSounds.ts';
import { h } from '../ui/dom.ts';

let current: { stop(): void } | null = null;

/** Stops the scene preview that is playing, if any. */
export const stopScenePreview = () => current?.stop();
export const scenePreviewPlaying = () => current !== null;

/**
 * Plays a scene in the editor viewport the way the game would run it: camera shots move the editor camera along the
 * game's route between letterbox bars, messages show in a box that waits for Continue (Enter or Space) or closes
 * itself, sounds play through the editor's audio, and fired inputs are listed but not executed. Esc or Stop ends it and
 * puts the camera back; Fast runs the clock at four times the speed.
 */
export function playScene(editor: Editor, scene: Scene, hooks: { onBeat?: (active: number[]) => void; onEnd?: () => void } = {}): void {
  stopScenePreview();
  if (editor.view !== '3d') editor.setView3dOrTop('3d');
  const saved = { pos: editor.camera.position.clone(), fwd: editor.controls.forward().clone() };
  const top = h('div.cine-bar.top'), bottom = h('div.cine-bar.bottom');
  top.hidden = bottom.hidden = true;
  const caption = h('div.cine-caption');
  const box = h('div', { hidden: true, style: { position: 'absolute', left: '50%', bottom: '64px', transform: 'translateX(-50%)', maxWidth: '640px', minWidth: '320px', background: 'rgba(8,10,14,.86)', border: '1px solid #ffffff40', borderRadius: '6px', padding: '10px 14px', color: '#fff', font: '14px/1.4 sans-serif', zIndex: '30' } });
  const log = h('div', { style: { position: 'absolute', left: '12px', bottom: '64px', color: '#ffd070', font: '12px/1.5 monospace', zIndex: '30', pointerEvents: 'none' } });
  let fast = false;
  const fastBtn = h('button', { onclick: () => { fast = !fast; fastBtn.classList.toggle('active', fast); } }, '⏩ Fast ×4');
  const controls = h('div', { style: { position: 'absolute', right: '12px', bottom: '64px', display: 'flex', gap: '6px', zIndex: '31' } }, fastBtn, h('button', { onclick: () => stop() }, '■ Stop (Esc)'));
  editor.container.append(top, bottom, caption, box, log, controls);

  const active = new Set<number>();
  const logged: string[] = [];
  const waiters: { left: number; fn: () => void }[] = [];
  let shot: { frames: Vector3[]; look: Vector3; t: number; length: number; done: () => void } | null = null;
  let proceed: (() => void) | null = null;
  let raf = 0, last = performance.now(), stopped = false;

  const status = () => {
    const names = [...active].sort((a, b) => a - b).map((i) => `${i + 1}. ${BEATS[scene.beats[i].kind].icon}`).join('  ');
    caption.textContent = `▶ ${scene.name}  ·  ${names || 'done'}  ·  Esc stops`;
    hooks.onBeat?.([...active]);
  };
  const showLog = () => { log.replaceChildren(...logged.slice(-4).map((l) => h('div', {}, l))); };

  const closeMessage = () => { box.hidden = true; box.replaceChildren(); proceed = null; };
  const host: SceneHost = {
    shot(target, done) {
      const s = cameraShots(editor.doc).find((x) => x.camera.get('targetname')?.toLowerCase() === target.trim().toLowerCase());
      if (!s?.route.length) { logged.push(`⚠ no camera shot "${target}"`); showLog(); host.wait(0.5, done); return; }
      shot = { frames: simulateShot(s.route, s.speed, s.duration), look: s.lookAt ?? s.route[0].clone().add(new Vector3(100, 0, 0)), t: 0, length: s.duration, done };
      top.hidden = bottom.hidden = false;
    },
    message(b: SceneBeat, auto, done) {
      box.replaceChildren(
        h('div', {}, ...(b.speaker?.trim() ? [h('b', {}, `${b.speaker.trim()}: `)] : []), (b.text ?? '').trim()),
        ...(b.hint?.trim() ? [h('div', { style: { fontStyle: 'italic', opacity: '0.8' } }, b.hint.trim())] : []),
        auto > 0 ? h('div', { style: { fontSize: '11px', opacity: '0.6', marginTop: '4px' } }, `closes after ${auto}s`) : h('button', { style: { marginTop: '8px' }, onclick: () => proceed?.() }, 'Continue (Enter)'));
      box.hidden = false;
      const finish = () => { closeMessage(); done(); };
      if (auto > 0) host.wait(auto, finish);
      else proceed = finish;
    },
    sound(b) {
      const path = b.sound?.trim() ? soundPath(b.sound) : soundPath(editor.doc.entities.find((e) => e.get('targetname')?.toLowerCase() === (b.target ?? '').trim().toLowerCase())?.get('message'));
      if (!path) { logged.push('⚠ no sound to play'); showLog(); return; }
      void audio.preview(path).then((len) => { if (!len) { logged.push(`⚠ can't play ${path}`); showLog(); } });
      logged.push(`🔊 ${b.sound?.trim() || b.target}`); showLog();
    },
    fire(b) { logged.push(`⚡ ${b.target}.${b.input?.trim() || 'Trigger'}${b.param ? ` ${b.param}` : ''}`); showLog(); },
    wait(seconds, fn) { waiters.push({ left: seconds, fn }); },
    beat(i, state) { if (state === 'start') active.add(i); else active.delete(i); status(); },
    finished() { host.wait(0.8, () => stop()); },
  };

  const frame = (now: number) => {
    if (stopped) return;
    // real time, so a slow frame rate doesn't slow the scene; a long gap (the tab was in the background) counts as at most a second
    const dt = Math.min(1, (now - last) / 1000) * (fast ? 4 : 1);
    last = now;
    if (shot) {
      shot.t += dt;
      if (shot.t >= shot.length) {
        const done = shot.done;
        shot = null;
        top.hidden = bottom.hidden = true;
        done();
      } else {
        editor.camera.position.copy(shot.frames[Math.min(shot.frames.length - 1, Math.floor(shot.t * 60))]);
        editor.controls.lookAt(shot.look);
      }
    }
    for (const w of [...waiters]) {
      w.left -= dt;
      if (w.left <= 0) { waiters.splice(waiters.indexOf(w), 1); w.fn(); }
    }
    raf = requestAnimationFrame(frame);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); stop(); }
    else if ((e.key === 'Enter' || e.key === ' ') && proceed) { e.preventDefault(); e.stopPropagation(); proceed(); }
  };
  const runner = runScene(scene, host);
  function stop() {
    if (stopped) return;
    stopped = true;
    runner.stop();
    cancelAnimationFrame(raf);
    window.removeEventListener('keydown', onKey, true);
    for (const el of [top, bottom, caption, box, log, controls]) el.remove();
    editor.camera.position.copy(saved.pos);
    editor.controls.lookAt(saved.pos.clone().add(saved.fwd));
    if (current === handle) current = null;
    hooks.onEnd?.();
  }
  const handle = { stop };
  current = handle;
  window.addEventListener('keydown', onKey, true);
  status();
  raf = requestAnimationFrame(frame);
}
