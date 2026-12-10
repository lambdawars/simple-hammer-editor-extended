import { newId, SPEAKERS, type SceneBeat } from './mission.ts';

/**
 * Scenes as plain text, so a dialogue can be written or pasted in one go and read back.
 *
 *   Commander: Welcome to the border.            a message (speaker: text)
 *   (They are watching the road.)                 its hint line, on the line after
 *   Teo: Radio check, one two.                    another speaker
 *   More of the same message.                     a line without a speaker continues the one above
 *   Commander: Move out. {4}                      {N} at the end: closes itself after N seconds
 *   [shot shot_intro]                             a camera shot from the Cinema panel (+N pauses after it)
 *   [wait 2]                                      a pause
 *   [sound vo/radio.wav 5]                        a sound file and how long it plays ([sound @name 5]: an ambient_generic)
 *   [fire convoy_go Trigger]                      an input to an entity (a value may follow; +N pauses after it)
 *   & Teo: Over.     & [sound radio.wav 3]        a line starting with & starts together with the line before it
 *   @2 [fire gate1 Open]     & @2 Teo: Over.     @N before a line (after any &) delays its start by N seconds
 *   // a comment, and blank lines, are ignored
 */

export interface ScriptResult { beats: SceneBeat[]; warnings: string[] }

const num = (s: string | undefined) => { const n = parseFloat(s ?? ''); return Number.isFinite(n) && n >= 0 ? n : undefined; };

/** A speaker is up to three words, starting with a capital or one of the offered names. */
const SPEAKER = /^([^:\[\](){}&]{1,32}?):\s*(.*)$/;
const looksLikeSpeaker = (name: string) => {
  const n = name.trim();
  if (!n || n.split(/\s+/).length > 3) return false;
  return SPEAKERS.some((s) => s.toLowerCase() === n.toLowerCase()) || /^[A-Z#]/.test(n);
};

/** Parses a script into beats, with a warning for every line that could not be read. */
export function parseScript(src: string, defaultSpeaker = 'Commander'): ScriptResult {
  const beats: SceneBeat[] = [];
  const warnings: string[] = [];
  let last: SceneBeat | null = null;
  let speaker = defaultSpeaker;
  let blank = true;
  src.split(/\r?\n/).forEach((raw, ln) => {
    let line = raw.trim();
    const at = (t: string) => warnings.push(`Line ${ln + 1}: ${t}`);
    if (!line) { blank = true; return; }
    if (line.startsWith('//')) return;
    let together = false;
    if (line.startsWith('&')) { together = true; line = line.slice(1).trim(); }
    let delay: number | undefined;
    const lead = /^@(\d+(?:\.\d+)?)s?\s+(?=\S)/.exec(line);
    if (lead) { delay = num(lead[1]); line = line.slice(lead[0].length); }
    const mk = (b: Omit<SceneBeat, 'id'>) => { const beat: SceneBeat = { id: newId('b'), ...b, ...(together && beats.length ? { together: true } : {}), ...(delay ? { delay } : {}) }; beats.push(beat); last = beat; blank = false; };

    // a hint line for the message above
    const hint = /^\((.*)\)$/.exec(line);
    if (hint && !together) {
      if (last?.kind === 'message' && !last.hint) last.hint = hint[1].trim();
      else at('a (hint) line needs a message right above it');
      return;
    }

    // a non-dialogue beat in brackets
    const br = /^\[(.*)\]$/.exec(line);
    if (br) {
      const w = br[1].trim().split(/\s+/);
      const kind = w[0]?.toLowerCase();
      const plus = w.length > 1 && /^\+\d/.test(w[w.length - 1]) ? num(w.pop()!.slice(1)) : undefined;
      if (kind === 'shot') {
        if (!w[1]) return at('[shot] needs a shot name');
        mk({ kind: 'shot', target: w[1], ...(plus ? { seconds: plus } : {}) });
      } else if (kind === 'wait') {
        mk({ kind: 'wait', seconds: num(w[1]) ?? 1 });
      } else if (kind === 'sound') {
        if (!w[1]) return at('[sound] needs a file or @name');
        const sec = num(w[2]) ?? 3;
        mk(w[1].startsWith('@') ? { kind: 'sound', target: w[1].slice(1), seconds: sec } : { kind: 'sound', sound: w[1], seconds: sec });
      } else if (kind === 'fire') {
        if (!w[1]) return at('[fire] needs an entity name');
        mk({ kind: 'fire', target: w[1], input: w[2] ?? 'Trigger', ...(w.length > 3 ? { param: w.slice(3).join(' ') } : {}), ...(plus ? { seconds: plus } : {}) });
      } else at(`don't know [${w[0] ?? ''}]: use shot, wait, sound or fire`);
      return;
    }

    // dialogue: "Speaker: text", or a continuation of the message above
    let seconds: number | undefined;
    const auto = /\s*\{(\d+(?:\.\d+)?)s?\}\s*$/.exec(line);
    if (auto) { seconds = num(auto[1]); line = line.slice(0, auto.index).trim(); }
    const m = SPEAKER.exec(line);
    if (m && looksLikeSpeaker(m[1])) {
      speaker = m[1].trim();
      if (!m[2].trim()) return at(`${speaker} has nothing to say`);
      mk({ kind: 'message', speaker, text: m[2].trim(), ...(seconds ? { seconds } : {}) });
    } else if (last?.kind === 'message' && !blank && !together) {
      last.text = `${last.text} ${line}`.trim();
      if (seconds) last.seconds = seconds;
    } else {
      mk({ kind: 'message', speaker, text: line, ...(seconds ? { seconds } : {}) });
    }
  });
  return { beats, warnings };
}

/** The script for a list of beats: what `parseScript` reads back into the same beats. */
export function beatsToScript(beats: SceneBeat[]): string {
  return beats.map((b) => {
    const pre = (b.together ? '& ' : '') + (b.delay ? `@${b.delay} ` : '');
    const plus = b.seconds && (b.kind === 'shot' || b.kind === 'fire') ? ` +${b.seconds}` : '';
    switch (b.kind) {
      case 'message': return `${pre}${b.speaker ? `${b.speaker}: ` : ''}${(b.text ?? '').replace(/\n/g, ' ')}${b.seconds ? ` {${b.seconds}}` : ''}${b.hint ? `\n(${b.hint})` : ''}`;
      case 'shot': return `${pre}[shot ${b.target ?? ''}${plus}]`;
      case 'wait': return `${pre}[wait ${b.seconds ?? 1}]`;
      case 'sound': return `${pre}[sound ${b.sound ? b.sound : `@${b.target ?? ''}`} ${b.seconds ?? 3}]`;
      case 'fire': return `${pre}[fire ${b.target ?? ''} ${b.input || 'Trigger'}${b.param ? ` ${b.param}` : ''}${plus}]`;
    }
  }).join('\n');
}
