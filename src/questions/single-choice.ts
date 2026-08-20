import { binaryGrade, type BaseQuestion, type Grade } from '../core/model';
import { typeLiteral } from '../core/question-type';
import type {
  JsonSchema,
  ParseContext,
  QuestionType,
  RenderContext,
  ReviewDescription,
} from '../core/question-type';
import { optNumber, reqStringArray, resolveOptionRef } from '../core/validate';
import { renderChoiceList } from './shared/choice-list';

/** Exactly one of N options is correct. */
export interface SingleChoiceQuestion extends BaseQuestion {
  readonly type: 'single';
  readonly options: readonly string[];
  /** Canonical index into {@link options}. */
  readonly answer: number;
}

/** The picked option's canonical index, or `null` while unanswered. */
export type SingleChoiceAnswer = number | null;

/**
 * ```yaml
 * - type: single
 *   text: Which keyword declares an interface?
 *   options: [interface, type, class, struct]
 *   answer: 0          # or: answer: interface
 * ```
 */
export const singleChoiceType: QuestionType<SingleChoiceQuestion, SingleChoiceAnswer> = {
  type: 'single',
  label: 'Single choice',

  parse(raw, ctx: ParseContext): SingleChoiceQuestion {
    const options = reqStringArray(raw, 'options', ctx.path, 2);
    return {
      id: ctx.id,
      type: 'single',
      text: String(raw.text),
      explanation: raw.explanation === undefined ? undefined : String(raw.explanation),
      points: optNumber(raw, 'points', ctx.path, ctx.defaults.points),
      options,
      answer: resolveOptionRef(raw.answer, options, `${ctx.path}.answer`),
    };
  },

  emptyAnswer: () => null,

  parseAnswer(raw, question): SingleChoiceAnswer {
    return typeof raw === 'number' &&
      Number.isInteger(raw) &&
      raw >= 0 &&
      raw < question.options.length
      ? raw
      : null;
  },

  isAnswered: (_question, answer) => answer !== null,

  render(ctx: RenderContext<SingleChoiceQuestion, SingleChoiceAnswer>): void {
    renderChoiceList(ctx, {
      options: ctx.question.options,
      multiple: false,
      selected: ctx.answer === null ? new Set() : new Set([ctx.answer]),
      correct: new Set([ctx.question.answer]),
      onSelect: (selected) => ctx.setAnswer([...selected][0] ?? null),
    });
  },

  grade(question, answer): Grade {
    return binaryGrade(answer === question.answer);
  },

  describe(question, answer): ReviewDescription {
    return {
      expected: question.options[question.answer] ?? '',
      given: answer === null ? '' : question.options[answer] ?? '',
    };
  },

  aiSchema(): JsonSchema {
    return {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'text', 'options', 'answer', 'explanation'],
      properties: {
        type: typeLiteral('single'),
        text: { type: 'string' },
        options: { type: 'array', items: { type: 'string' }, minItems: 3, maxItems: 6 },
        answer: { type: 'integer', description: 'Zero-based index of the correct option.' },
        explanation: { type: 'string' },
      },
    };
  },

  aiHint: () =>
    'single: one correct option out of 3-5. Distractors must be plausible and drawn from the source material, never obviously absurd.',
};
