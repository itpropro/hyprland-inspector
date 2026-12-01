import { expect, test } from 'bun:test';
import { keyComboFromChar, latchedKeyCombo } from '../src/bind-keys';

const noMods = { metaKey: false, shiftKey: false, ctrlKey: false, altKey: false };

test('resolves soft-keyboard events without DOM code alongside latched modifiers', () => {
  expect(latchedKeyCombo({ ...noMods, code: '', key: 'q' }, ['SUPER'])).toBe('SUPER + Q');
  expect(latchedKeyCombo({ ...noMods, code: '', key: '2' }, ['SUPER', 'SHIFT'])).toBe('SUPER + SHIFT + 2');
  expect(latchedKeyCombo({ ...noMods, code: '', key: 'Enter' }, ['SUPER'])).toBe('SUPER + Return');
  expect(latchedKeyCombo({ ...noMods, code: '', key: 'Backspace' }, ['CTRL'])).toBe('CTRL + BackSpace');
  expect(latchedKeyCombo({ ...noMods, code: '', key: ' ' }, ['SUPER'])).toBe('SUPER + space');
  expect(latchedKeyCombo({ ...noMods, code: '', key: 'Unidentified' }, ['SUPER'])).toBeUndefined();
});

test('maps typed characters, shifted symbols, and iOS smart punctuation with latched modifiers', () => {
  expect(keyComboFromChar('q', ['SUPER'])).toBe('SUPER + Q');
  expect(keyComboFromChar('Q', ['SUPER'])).toBe('SUPER + SHIFT + Q');
  expect(keyComboFromChar('Q', ['SUPER', 'SHIFT'])).toBe('SUPER + SHIFT + Q');
  expect(keyComboFromChar('-', [])).toBe('minus');
  expect(keyComboFromChar('_', [])).toBe('SHIFT + minus');
  expect(keyComboFromChar('\u2014', [])).toBe('minus');
  expect(keyComboFromChar('\u201C', [])).toBe('SHIFT + apostrophe');
  expect(keyComboFromChar('\n', ['ALT'])).toBe('ALT + Return');
});
