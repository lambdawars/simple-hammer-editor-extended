import { beatGroup, messageTexts, type Scene, type SceneBeat } from './mission.ts';

/**
 * What a scene preview needs from its surroundings. The runner decides the order and the timing; the host shows things
 * and keeps the clock. This mirrors how `buildScenes` (missionBuild.ts) wires the real scene: a beat starts when the
 * previous one ends, a together beat starts with the one before it, and a message waits for Continue unless it closes itself.
 */
export interface SceneHost {
  /** Play a camera shot; call `done` when it is over. */
  shot(target: string, done: () => void): void;
  /** Show a message; call `done` when it is dismissed, or after `auto` seconds if that is above zero. */
  message(b: SceneBeat, auto: number, done: () => void): void;
  /** Start a sound (the runner waits `b.seconds` itself). */
  sound(b: SceneBeat): void;
  /** An input being fired (shown, not executed). */
  fire(b: SceneBeat): void;
  /** Call `fn` after `seconds` on the host's clock. */
  wait(seconds: number, fn: () => void): void;
  /** Progress, for a readout. */
  beat?(index: number, state: 'start' | 'end'): void;
  /** Every beat has ended. */
  finished(): void;
}

/** Runs a scene on a host. `stop` ends it quietly (the host should drop its own timers and overlays). */
export function runScene(sc: Scene, host: SceneHost): { stop(): void } {
  let stopped = false, running = 0, pending = 0;
  /** Beats of each group (a beat and the together beats after it) that have not ended yet. */
  const left = new Map<number, number>();
  const check = () => { if (!stopped && running === 0 && pending === 0) host.finished(); };
  const later = (seconds: number, fn: () => void) => {
    if (seconds <= 0) return fn();
    pending++;
    host.wait(seconds, () => { pending--; if (!stopped) { fn(); check(); } });
  };

  /** Beat i is over: after `pause` it counts as done, and when every beat of its group is done the next group starts. */
  const end = (i: number, pause: number) => {
    if (stopped) return;
    running--;
    host.beat?.(i, 'end');
    const g = beatGroup(sc.beats, i);
    later(pause, () => {
      const n = (left.get(g.first) ?? 1) - 1;
      left.set(g.first, n);
      if (n === 0 && sc.beats[g.last + 1]) start(g.last + 1);
    });
    check();
  };

  /** Beat i is due: it waits out its own start delay, then begins. */
  const start = (i: number) => {
    if (stopped) return;
    const b = sc.beats[i];
    if (!b.together || i === 0) left.set(i, beatGroup(sc.beats, i).size);
    later(b.delay ?? 0, () => begin(i));
  };

  const begin = (i: number) => {
    if (stopped) return;
    const b = sc.beats[i];
    running++;
    host.beat?.(i, 'start');
    const next = sc.beats[i + 1];
    if (next?.together) start(i + 1);
    switch (b.kind) {
      case 'shot': host.shot(b.target ?? '', () => end(i, b.seconds ?? 0)); break;
      case 'wait': host.wait(b.seconds ?? 1, () => end(i, 0)); break;
      case 'sound': host.sound(b); host.wait(b.seconds ?? 3, () => end(i, 0)); break;
      case 'fire': host.fire(b); end(i, b.seconds ?? 0); break;
      case 'message': {
        const boxes = messageTexts({ text: b.text ?? '', speaker: b.speaker, hint: b.hint }).length;
        if (!boxes) { end(i, 0); break; }
        host.message(b, (b.seconds ?? 0) > 0 ? (b.seconds ?? 0) * boxes : 0, () => end(i, 0));
        break;
      }
    }
  };

  if (sc.beats.length) start(0);
  else host.finished();
  return { stop: () => { stopped = true; } };
}
