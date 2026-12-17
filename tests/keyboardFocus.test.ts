import { describe, expect, it } from 'vitest';
import { isTextField, isTyping } from '../src/render/cameraControls.ts';

function field(hidden: boolean, tagName = 'INPUT'): HTMLElement {
  return {
    tagName,
    isContentEditable: false,
    closest: (selector: string) => (hidden && selector === '[hidden]' ? ({} as Element) : null),
  } as unknown as HTMLElement;
}

describe('camera flight keyboard focus', () => {
  it('takes keys in a visible form field', () => {
    expect(isTextField(field(false))).toBe(true);
    expect(isTyping({ target: field(false) } as unknown as KeyboardEvent)).toBe(true);
    expect(isTyping({ target: field(false, 'SELECT') } as unknown as KeyboardEvent)).toBe(true);
  });

  it('ignores a field left active inside a hidden or closed dialog', () => {
    expect(isTextField(field(true))).toBe(false);
    expect(isTyping({ target: field(true) } as unknown as KeyboardEvent)).toBe(false);
    expect(isTyping({ target: field(true, 'TEXTAREA') } as unknown as KeyboardEvent)).toBe(false);
  });

  it('never treats buttons as text fields', () => {
    expect(isTextField(field(false, 'BUTTON'))).toBe(false);
    expect(isTyping({ target: field(true, 'BUTTON') } as unknown as KeyboardEvent)).toBe(false);
  });
});
