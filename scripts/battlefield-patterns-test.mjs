import { planBattlefield, captureBalance } from '../src/gen/battlefield.ts';
for (const pattern of ['balanced','center','perimeter','wide','narrow'])
  for (const flagCount of [6, 12, 20]) {
    const t = Date.now();
    try {
      const p = planBattlefield({ preset: 'village', seed: 2, size: 128, pattern, flagCount });
      const r = p.flags.map((f) => Math.hypot(...f)), xs = p.flags.map((f) => f[0]), ys = p.flags.map((f) => f[1]);
      console.log(pattern.padEnd(9), String(flagCount).padStart(2), 'flags', p.flags.length, 'meanR', Math.round(r.reduce((a, b) => a + b) / r.length), 'xrange', Math.round(Math.max(...xs) - Math.min(...xs)), 'yrange', Math.round(Math.max(...ys) - Math.min(...ys)), 'bal', captureBalance(p.teams, p.flags).toFixed(3), Date.now() - t + 'ms');
    } catch (e) { console.log(pattern, flagCount, 'ERR', e.message); }
  }
