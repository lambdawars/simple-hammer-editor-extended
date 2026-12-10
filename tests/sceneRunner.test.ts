import { describe, expect, it } from 'vitest';
import { runScene, type SceneHost } from '../src/lw/sceneRunner.ts';
import type { Scene } from '../src/lw/mission.ts';

/** A virtual clock host: records when each beat starts and ends; messages wait for `press()`. */
function fakeHost(shots: Record<string, number> = {}) {
  let now = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const log: string[] = [];
  let press: (() => void) | null = null;
  let finished = -1;
  const after = (s: number, fn: () => void) => timers.push({ at: now + s, fn });
  const host: SceneHost = {
    shot: (t, done) => { log.push(`shot ${t} @${now}`); after(shots[t] ?? 5, done); },
    message: (b, auto, done) => { log.push(`msg ${b.text} auto=${auto} @${now}`); if (auto > 0) after(auto, done); else press = done; },
    sound: (b) => log.push(`sound ${b.sound ?? b.target} @${now}`),
    fire: (b) => log.push(`fire ${b.target}.${b.input ?? 'Trigger'} @${now}`),
    wait: after,
    beat: (i, s) => log.push(`${s} ${i} @${now}`),
    finished: () => { finished = now; },
  };
  const advance = (to: number) => {
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > to) break;
      timers.shift(); now = t.at; t.fn();
    }
    now = to;
  };
  return { host, log, advance, press: () => { const p = press; press = null; p?.(); }, finishedAt: () => finished, now: () => now };
}

const scene = (beats: Scene['beats']): Scene => ({ id: 's', name: 'S', beats });

describe('scene runner', () => {
  it('runs beats in order: shot length, a Continue, a wait, a fire', () => {
    const h = fakeHost({ shot_a: 6 });
    runScene(scene([
      { id: '1', kind: 'shot', target: 'shot_a', seconds: 1 },
      { id: '2', kind: 'message', text: 'Hello', speaker: 'Commander' },
      { id: '3', kind: 'wait', seconds: 2 },
      { id: '4', kind: 'fire', target: 'gate1', input: 'Open' },
    ]), h.host);
    h.advance(6.5);
    expect(h.log.filter((l) => l.startsWith('msg'))).toEqual([]);
    h.advance(7);
    expect(h.log).toContain('msg Hello auto=0 @7');
    h.advance(20);
    expect(h.finishedAt()).toBe(-1); // still waiting for Continue
    h.press();
    h.advance(21.9);
    expect(h.log.filter((l) => l.startsWith('fire'))).toEqual([]);
    h.advance(22);
    expect(h.log).toContain('fire gate1.Open @22');
    expect(h.finishedAt()).toBe(22);
  });

  it('together beats start with the one before; the next waits for the together beat itself', () => {
    const h = fakeHost({ a: 4 });
    runScene(scene([
      { id: '1', kind: 'shot', target: 'a' },
      { id: '2', kind: 'sound', sound: 'vo/x.wav', seconds: 6, together: true },
      { id: '3', kind: 'fire', target: 'go' },
    ]), h.host);
    h.advance(0);
    expect(h.log).toContain('sound vo/x.wav @0');
    h.advance(5);
    expect(h.log.filter((l) => l.startsWith('fire'))).toEqual([]); // the fire follows the sound (6 s), not the shot (4 s)
    h.advance(6);
    expect(h.log).toContain('fire go.Trigger @6');
    expect(h.finishedAt()).toBe(6);
  });

  it('the next beat waits for the longest beat of a together group, a Continue included', () => {
    const h = fakeHost({ long: 8 });
    runScene(scene([
      { id: '1', kind: 'shot', target: 'long' },
      { id: '2', kind: 'sound', sound: 'vo/x.wav', seconds: 3, together: true },
      { id: '3', kind: 'message', text: 'Together too', together: true },
      { id: '4', kind: 'fire', target: 'after' },
    ]), h.host);
    h.advance(8);
    expect(h.log.filter((l) => l.startsWith('fire'))).toEqual([]); // the shot ended but the message waits for Continue
    h.press();
    h.advance(8);
    expect(h.log).toContain('fire after.Trigger @8');
    expect(h.finishedAt()).toBe(8);
  });

  it('a self-closing message lasts its seconds per box, and an empty message is skipped', () => {
    const h = fakeHost();
    runScene(scene([
      { id: '1', kind: 'message', text: 'Quick one', seconds: 3 },
      { id: '2', kind: 'message', text: '' },
      { id: '3', kind: 'wait', seconds: 1 },
    ]), h.host);
    h.advance(2.9);
    expect(h.log.filter((l) => l.startsWith('start 2'))).toEqual([]);
    h.advance(3.1);
    expect(h.log.some((l) => l.startsWith('start 2 @3'))).toBe(true);
    h.advance(10);
    expect(h.finishedAt()).toBe(4);
  });

  it('stop ends it quietly, and an empty scene finishes at once', () => {
    const h = fakeHost();
    const r = runScene(scene([{ id: '1', kind: 'wait', seconds: 5 }, { id: '2', kind: 'fire', target: 'x' }]), h.host);
    h.advance(1);
    r.stop();
    h.advance(10);
    expect(h.log.some((l) => l.startsWith('fire'))).toBe(false);
    expect(h.finishedAt()).toBe(-1);
    const e = fakeHost();
    runScene(scene([]), e.host);
    expect(e.finishedAt()).toBe(0);
  });
});

describe('start delays', () => {
  it('a delay holds a beat back: after the previous group, or after the group starts for a together beat', () => {
    const h = fakeHost({ a: 6 });
    runScene({ id: 's', name: 'S', beats: [
      { id: '1', kind: 'shot', target: 'a' },
      { id: '2', kind: 'fire', target: 'door', input: 'Open', together: true, delay: 2 },
      { id: '3', kind: 'fire', target: 'late', delay: 3 },
    ] }, h.host);
    h.advance(1.9);
    expect(h.log.some((l) => l.startsWith('fire'))).toBe(false);
    h.advance(2);
    expect(h.log).toContain('fire door.Open @2');
    h.advance(8.9);
    expect(h.log.some((l) => l.startsWith('fire late'))).toBe(false);
    h.advance(9);
    expect(h.log).toContain('fire late.Trigger @9'); // 6 s shot, then 3 s delay
    expect(h.finishedAt()).toBe(9);
  });
  it('a delay on the first beat holds the whole scene', () => {
    const h = fakeHost();
    runScene({ id: 's', name: 'S', beats: [{ id: '1', kind: 'fire', target: 'x', delay: 4 }] }, h.host);
    h.advance(3.9);
    expect(h.log).toEqual([]);
    h.advance(4);
    expect(h.log).toContain('fire x.Trigger @4');
  });
});
