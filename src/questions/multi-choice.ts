import { binaryGrade, partialGrade, type BaseQuestion, type Grade } from '../core/model';
import { typeLiteral } from '../core/question-type';
import type {
  JsonSchema,
  ParseContext,
  QuestionType,
  RenderContext,
  ReviewDescription,
} from '../core/question-type';
import { assertUnique, optNumber, QuizParseError, reqStringArray, resolveOptionRef } from '../core/validate';
import { renderChoiceList } from './shared/choice-list';

/** Any number of the N options may be correct. */
export interface MultiChoiceQuestion extends BaseQuestion {
  readonly type: 'multi';
  readonly options: readonly string[];
  /** Canonical indices, ascending. */
  readonly answer: readonly number[];
}

/** Canonical indices the learner has ticked. */
export type MultiChoiceAnswer = readonly number[];

/**
 * ```yaml
 * - type: multi
 *   text: Which of these are primitive types?
 *   options: [string, object, symbol, Array]
 *   answer: [0, 2]     # or: answer: [string, symbol]
 * ```
 */
export const multiChoiceType: QuestionType<MultiChoiceQuestion, MultiChoiceAnswer> = {
  type: 'multi',
  label: 'Multiple choice',

  parse(raw, ctx: ParseContext): MultiChoiceQuestion {
    const options = reqStringArray(raw, 'options', ctx.path, 2);
    const rawAnswer = raw.answer;
    if (!Array.isArray(rawAnswer) || rawAnswer.length === 0) {
      throw new QuizParseError('expected a non-empty list of correct options', `${ctx.path}.answer`);
    }
    const answer = rawAnswer
      .map((ref, i) => resolveOptionRef(ref, options, `${ctx.path}.answer[${i}]`))
      .sort((a, b) => a - b);
    assertUnique(answer, `${ctx.path}.answer`);

    return {
      id: ctx.id,
      type: 'multi',
      text: String(raw.text),
      explanation: raw.explanation === undefined ? undefined : String(raw.explanation),
      points: optNumber(raw, 'points', ctx.path, ctx.defaults.points),
      options,
      answer,
    };
  },

  emptyAnswer: () => [],

  parseAnswer(raw, question): MultiChoiceAnswer {
    if (!Array.isArray(raw)) return [];
    const valid = raw.filter(
      (value): value is number =>
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 0 &&
        value < question.options.length,
    );
    return [...new Set(valid)].sort((a, b) => a - b);
  },

  isAnswered: (_question, answer) => answer.length > 0,

  render(ctx: RenderContext<MultiChoiceQuestion, MultiChoiceAnswer>): void {
    renderChoiceList(ctx, {
      options: ctx.question.options,
      multiple: true,
      selected: new Set(ctx.answer),
      correct: new Set(ctx.question.answer),
      onSelect: (selected) => ctx.setAnswer([...selected].sort((a, b) => a - b)),
    });
  },

  /**
   * Partial credit uses `(hits - misses) / expected`, floored at zero.
   *
   * Plain `hits / expected` would reward ticking every box, which is the one
   * strategy a multiple-answer question must not pay for; subtracting wrong
   * picks makes a blanket selection worth nothing.
   */
  grade(question, answer, { partialCredit }): Grade {
    const correct = new Set(question.answer);
    const picked = new Set(answer);
    const hits = [...picked].filter((i) => correct.has(i)).length;
    const misses = picked.size - hits;
    const exact = hits === correct.size && misses === 0;

    if (!partialCredit) return binaryGrade(exact);
    if (exact) return binaryGrade(true);
    return partialGrade((hits - misses) / correct.size);
  },

  describe(question, answer): ReviewDescription {
    const label = (index: number) => question.options[index] ?? '';
    return {
      expected: question.answer.map(label).join('; '),
      given: answer.map(label).join('; '),
    };
  },

  /** e.g. `1/2` — one of the two correct options was picked. */
  partialLabel(question, answer): string {
    const correct = new Set(question.answer);
    const hits = answer.filter((i) => correct.has(i)).length;
    return `${hits}/${correct.size}`;
  },

  aiSchema(): JsonSchema {
    return {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'text', 'options', 'answer', 'explanation'],
      properties: {
        type: typeLiteral('multi'),
        text: { type: 'string' },
        options: { type: 'array', items: { type: 'string' }, minItems: 4, maxItems: 6 },
        answer: {
          type: 'array',
          items: { type: 'integer' },
          description: 'Zero-based indices of every correct option; at least two.',
        },
        explanation: { type: 'string' },
      },
    };
  },

  aiHint: () =>
    'multi: two or more correct options out of 4-6. State in the question text that several answers apply.',
};
