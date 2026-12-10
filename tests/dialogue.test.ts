import { describe, expect, it } from 'vitest';
import { beatsToScript, parseScript } from '../src/lw/dialogue.ts';

describe('dialogue scripts', () => {
  it('reads speakers, continuations, hints and self-closing seconds', () => {
    const r = parseScript(`
// opening
Commander: Welcome to the border.
(They are watching the road.)
Teo: Radio check, one two.
Still on the radio.
Commander: Move out. {4}
`);
    expect(r.warnings).toEqual([]);
    expect(r.beats.map((b) => [b.kind, b.speaker, b.text, b.hint, b.seconds])).toEqual([
      ['message', 'Commander', 'Welcome to the border.', 'They are watching the road.', undefined],
      ['message', 'Teo', 'Radio check, one two. Still on the radio.', undefined, undefined],
      ['message', 'Commander', 'Move out.', undefined, 4],
    ]);
  });

  it('a line with no speaker after a blank line starts a new message by the last speaker', () => {
    const r = parseScript('Teo: First.\n\nSecond thing.');
    expect(r.beats.map((b) => [b.speaker, b.text])).toEqual([['Teo', 'First.'], ['Teo', 'Second thing.']]);
  });

  it('reads shots, waits, sounds, fires and together lines', () => {
    const r = parseScript(`[shot shot_intro +1]
[wait 2.5]
& [sound vo/radio.wav 5]
[sound @alarm 3]
[fire convoy_go Trigger]
[fire gate1 SetSpeed 40 +2]
& Teo: Over.`);
    expect(r.warnings).toEqual([]);
    const b = r.beats;
    expect(b.map((x) => x.kind)).toEqual(['shot', 'wait', 'sound', 'sound', 'fire', 'fire', 'message']);
    expect(b[0]).toMatchObject({ target: 'shot_intro', seconds: 1 });
    expect(b[1].seconds).toBe(2.5);
    expect(b[2]).toMatchObject({ sound: 'vo/radio.wav', seconds: 5, together: true });
    expect(b[3]).toMatchObject({ target: 'alarm', seconds: 3 });
    expect(b[5]).toMatchObject({ target: 'gate1', input: 'SetSpeed', param: '40', seconds: 2 });
    expect(b[6]).toMatchObject({ together: true, speaker: 'Teo' });
  });

  it('warns about lines it cannot read and does not treat a lowercase phrase as a speaker', () => {
    const r = parseScript('[dance now]\n(a hint with nothing above)\n[shot]\nnote: this is just text');
    expect(r.warnings).toHaveLength(3);
    expect(r.beats.map((b) => [b.kind, b.speaker, b.text])).toEqual([['message', 'Commander', 'note: this is just text']]);
  });

  it('round trips: a scene written as a script reads back the same', () => {
    const src = parseScript(`Commander: Hold the line. {5}
(Mind the roofs.)
[shot a +1]
& [sound vo/x.wav 4]
Teo: Copy that.
[fire gate1 Open]
[wait 3]
[sound @alarm 2]`).beats;
    const back = parseScript(beatsToScript(src)).beats;
    const strip = (l: typeof src) => l.map(({ id: _id, ...rest }) => rest);
    expect(strip(back)).toEqual(strip(src));
  });
});

describe('start delays in scripts', () => {
  it('reads @N after any &, on every kind of line, and writes it back', () => {
    const r = parseScript('[shot a]\n& @2 [fire gate1 Open]\n@1.5 Teo: Late line.\n& @3 Commander: Together and late.');
    expect(r.warnings).toEqual([]);
    expect(r.beats.map((b) => [b.kind, b.together, b.delay])).toEqual([['shot', undefined, undefined], ['fire', true, 2], ['message', undefined, 1.5], ['message', true, 3]]);
    const back = parseScript(beatsToScript(r.beats)).beats;
    expect(back.map((b) => [b.kind, b.together, b.delay])).toEqual(r.beats.map((b) => [b.kind, b.together, b.delay]));
  });
});
