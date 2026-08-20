import { describe, expect, it } from 'vitest';
import { createRegistry } from '../src/questions';
import { parseQuiz, type QuizDefaults } from '../src/parser/parse-quiz';
import { QuizSession } from '../src/state/session';
import { reviewAnswers, toReviewItem } from '../src/ai/review-answers';
import { LlmError, type CompletionRequest, type LlmProvider } from '../src/ai/llm-provider';
import type { Question } from '../src/core/model';

const registry = createRegistry();
const defaults: QuizDefaults = {
  checkMode: 'end',
  partialCredit: true,
  shuffleQuestions: false,
  shuffleOptions: false,
};

const QUESTIONS = [
  { id: 'q1', type: 'single', text: 'One?', options: ['a', 'b', 'c'], answer: 1 },
  { id: 'q2', type: 'multi', text: 'Two?', options: ['a', 'b', 'c', 'd'], answer: [0, 2] },
  { id: 'q3', type: 'text', text: 'Three?', answer: ['interface'] },
  { id: 'q4', type: 'match', text: 'Four?', pairs: [['a', '1'], ['b', '2']] },
  { id: 'q5', type: 'written', text: 'Five.', criteria: 'Passive voice.' },
];

const parse = (extra: Record<string, unknown> = {}) =>
  parseQuiz({ id: 'fixture', title: 'Fixture', questions: QUESTIONS, ...extra }, registry, defaults);

function question(id: string): Question {
  const found = parse().quiz?.questions.find((q) => q.id === id);
  if (!found) throw new Error(`missing fixture ${id}`);
  return found;
}

const item = (id: string, answer: unknown) =>
  toReviewItem(registry.require(question(id).type), question(id), answer);

/** A provider that answers with whatever the test hands it. */
function fakeProvider(reply: unknown, seen: CompletionRequest[] = []): LlmProvider {
  return {
    name: 'Fake',
    isConfigured: () => true,
    complete: async (request) => {
      seen.push(request);
      return reply;
    },
    chat: async () => '',
    listModels: async () => [],
  };
}

describe('toReviewItem', () => {
  it('states a single choice in words, not indices', () => {
    expect(item('q1', 2)).toMatchObject({ expected: 'b', given: 'c', open: false });
  });

  it('lists every ticked option of a multiple choice', () => {
    expect(item('q2', [0, 3])).toMatchObject({ expected: 'a; c', given: 'a; d' });
  });

  it('spells out matching links as arrows', () => {
    expect(item('q4', { 0: 1, 1: 0 })).toMatchObject({
      expected: 'a → 1; b → 2',
      given: 'a → 2; b → 1',
    });
  });

  it('sends the criteria, and the flag that says the model decides', () => {
    expect(item('q5', 'The fish was eaten.')).toMatchObject({
      expected: 'Passive voice.',
      given: 'The fish was eaten.',
      open: true,
    });
  });

  it('reports an unanswered question as empty rather than inventing one', () => {
    expect(item('q1', null).given).toBe('');
    expect(item('q3', '   ').given).toBe('');
  });
});

describe('reviewAnswers', () => {
  const items = [item('q1', 1), item('q5', 'The fish was eaten.')];

  it('marks a batch in one request, on the chat model', async () => {
    const seen: CompletionRequest[] = [];
    const provider = fakeProvider(
      {
        verdicts: [
          { id: 'q1', score: 1, feedback: 'Right.' },
          { id: 'q5', score: 0.5, feedback: 'Half way.' },
        ],
      },
      seen,
    );

    const verdicts = await reviewAnswers(provider, items, { language: 'Russian' });

    expect(verdicts.q5).toEqual({ score: 0.5, feedback: 'Half way.' });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.profile).toBe('chat');
    expect(seen[0]?.system).toContain('Russian');
    // Both questions travel in one prompt, each labelled with how it is graded.
    expect(seen[0]?.user).toContain('id=q1');
    expect(seen[0]?.user).toContain('already graded');
    expect(seen[0]?.user).toContain('you decide the score');
  });

  it('clamps a score the model made up', async () => {
    const provider = fakeProvider({
      verdicts: [
        { id: 'q1', score: 4, feedback: '' },
        { id: 'q5', score: -2, feedback: '' },
      ],
    });
    const verdicts = await reviewAnswers(provider, items, { language: '' });
    expect(verdicts.q1?.score).toBe(1);
    expect(verdicts.q5?.score).toBe(0);
  });

  it('fails when a question only the model can grade came back unmarked', async () => {
    const provider = fakeProvider({ verdicts: [{ id: 'q1', score: 1, feedback: 'Right.' }] });
    await expect(reviewAnswers(provider, items, { language: '' })).rejects.toThrow(LlmError);
  });

  it('tolerates a missing verdict for a question that grades itself', async () => {
    const provider = fakeProvider({ verdicts: [{ id: 'q5', score: 1, feedback: 'Good.' }] });
    const verdicts = await reviewAnswers(provider, items, { language: '' });
    expect(verdicts.q1).toBeUndefined();
  });

  it('never calls out for an empty batch', async () => {
    const seen: CompletionRequest[] = [];
    expect(await reviewAnswers(fakeProvider({}, seen), [], { language: '' })).toEqual({});
    expect(seen).toHaveLength(0);
  });
});

describe('an archived attempt with AI marking', () => {
  it('restores the verdicts, and grades the open question from them', () => {
    const { quiz } = parse({
      readonly: true,
      given: { q1: 1, q2: [0, 2], q3: 'interface', q4: { 0: 0, 1: 1 }, q5: 'The fish was eaten.' },
      reviews: { q5: { score: 1, feedback: 'Exactly right.' } },
    });
    const session = new QuizSession(quiz!, registry, 'test');

    expect(session.reviewOf(question('q5'))?.feedback).toBe('Exactly right.');
    expect(session.result().correctCount).toBe(5);
  });

  it('scores an open question zero when the archive lost its verdict', () => {
    const { quiz } = parse({
      readonly: true,
      given: { q5: 'The fish was eaten.' },
      reviews: { q5: 'not a verdict' },
    });
    const session = new QuizSession(quiz!, registry, 'test');
    expect(session.gradeOf(question('q5'))).toEqual({ score: 0, correct: false });
  });
});
