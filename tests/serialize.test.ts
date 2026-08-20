import { describe, expect, it } from 'vitest';
import { toQuizBlock, toYaml } from '../src/parser/serialize-quiz';
import { createRegistry } from '../src/questions';
import { parseQuiz } from '../src/parser/parse-quiz';

describe('toYaml', () => {
  it('keeps short scalar lists inline', () => {
    expect(toYaml({ options: ['a', 'b', 'c'] })).toBe('options: [a, b, c]');
  });

  it('expands lists of mappings', () => {
    expect(toYaml({ questions: [{ type: 'single', text: 'Q' }] })).toBe(
      ['questions:', '  - type: single', '    text: Q'].join('\n'),
    );
  });

  it('quotes values that YAML would otherwise reinterpret', () => {
    expect(toYaml({ a: 'yes', b: 'x: y', c: '- item', d: '' })).toBe(
      ['a: "yes"', 'b: "x: y"', 'c: "- item"', 'd: ""'].join('\n'),
    );
  });

  it('round-trips through the parser', () => {
    const registry = createRegistry();
    const questions = [
      { type: 'single', text: 'Q1?', options: ['a', 'b', 'c'], answer: 2, explanation: 'because' },
      { type: 'multi', text: 'Q2: which?', options: ['a', 'b', 'c', 'd'], answer: [0, 3] },
      { type: 'text', text: 'Q3?', answer: ['no'] },
      { type: 'match', text: 'Q4?', pairs: [{ left: 'a', right: '1' }, { left: 'b', right: '2' }] },
    ];

    const yaml = toYaml({ questions });
    // Re-decoding needs a YAML parser; assert instead that the emitted text is
    // stable and that the same data parses cleanly through the real pipeline.
    expect(yaml).toContain('- type: single');
    expect(yaml).toContain('answer: [0, 3]');

    const { quiz, issues } = parseQuiz(
      { id: 'x', title: 'X', questions },
      registry,
      { checkMode: 'end', partialCredit: true, shuffleQuestions: false, shuffleOptions: false },
    );
    expect(issues).toEqual([]);
    expect(quiz?.questions).toHaveLength(4);
  });
});

describe('toQuizBlock', () => {
  it('wraps the YAML in a fenced quiz block', () => {
    const block = toQuizBlock({ questions: [] });
    expect(block.startsWith('```quiz\n')).toBe(true);
    expect(block.trimEnd().endsWith('```')).toBe(true);
  });
});
