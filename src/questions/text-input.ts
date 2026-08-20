import { binaryGrade, type BaseQuestion, type Grade } from '../core/model';
import { typeLiteral } from '../core/question-type';
import type {
  JsonSchema,
  ParseContext,
  QuestionType,
  RenderContext,
  ReviewDescription,
} from '../core/question-type';
import { optBoolean, optNumber, optString, QuizParseError, reqStringArray } from '../core/validate';
import { normalizeText, parseNumber } from './shared/normalize';

/** The learner types the answer instead of picking it. */
export interface TextInputQuestion extends BaseQuestion {
  readonly type: 'text';
  /** Accepted answers; matching any one of them is correct. */
  readonly answer: readonly string[];
  readonly ignoreCase: boolean;
  /** Optional regular expression; when present it takes precedence. */
  readonly pattern?: string;
  /** Optional absolute tolerance for numeric answers, e.g. `0.01`. */
  readonly tolerance?: number;
  /** Placeholder text for the input. */
  readonly placeholder?: string;
}

/** The raw string the learner typed. */
export type TextInputAnswer = string;

/**
 * ```yaml
 * - type: text
 *   text: Which keyword declares an interface?
 *   answer: [interface]
 *   ignoreCase: true        # default
 * ```
 *
 * Numeric and pattern variants:
 * ```yaml
 *   answer: ["3.14"]
 *   tolerance: 0.01
 * # or
 *   answer: ["a hex colour"]
 *   pattern: '^#[0-9a-f]{6}$'
 * ```
 */
export const textInputType: QuestionType<TextInputQuestion, TextInputAnswer> = {
  type: 'text',
  label: 'Text input',

  parse(raw, ctx: ParseContext): TextInputQuestion {
    // A single string is the common case; accept it without list syntax.
    const answer =
      typeof raw.answer === 'string' || typeof raw.answer === 'number'
        ? [String(raw.answer)]
        : reqStringArray(raw, 'answer', ctx.path, 1);

    const pattern = optString(raw, 'pattern', ctx.path);
    if (pattern !== undefined) {
      try {
        new RegExp(pattern);
      } catch (error) {
        throw new QuizParseError(`invalid regular expression: ${String(error)}`, `${ctx.path}.pattern`);
      }
    }

    return {
      id: ctx.id,
      type: 'text',
      text: String(raw.text),
      explanation: raw.explanation === undefined ? undefined : String(raw.explanation),
      points: optNumber(raw, 'points', ctx.path, ctx.defaults.points),
      answer,
      ignoreCase: optBoolean(raw, 'ignoreCase', ctx.path, true),
      pattern,
      tolerance: raw.tolerance === undefined ? undefined : optNumber(raw, 'tolerance', ctx.path, 0),
      placeholder: optString(raw, 'placeholder', ctx.path),
    };
  },

  emptyAnswer: () => '',

  parseAnswer(raw): TextInputAnswer {
    if (typeof raw === 'string') return raw;
    // YAML turns a bare `given: 42` into a number; keep it rather than
    // discarding an answer over its spelling.
    return typeof raw === 'number' || typeof raw === 'boolean' ? String(raw) : '';
  },

  isAnswered: (_question, answer) => answer.trim() !== '',

  render(ctx: RenderContext<TextInputQuestion, TextInputAnswer>): void {
    const wrapper = ctx.el.createDiv({ cls: 'ngq-text-input' });
    const input = wrapper.createEl('input', {
      cls: 'ngq-text-field',
      attr: {
        type: 'text',
        placeholder: ctx.question.placeholder ?? '',
        spellcheck: 'false',
        autocomplete: 'off',
      },
    });
    input.value = ctx.answer;
    input.disabled = ctx.revealed;

    if (ctx.revealed) {
      wrapper.addClass(ctx.grade?.correct ? 'is-correct' : 'is-wrong');
      if (!ctx.grade?.correct) {
        const expected = wrapper.createDiv({ cls: 'ngq-expected' });
        expected.createSpan({ cls: 'ngq-expected-label', text: 'Expected: ' });
        expected.createSpan({ text: ctx.question.answer.join(' / ') });
      }
      return;
    }

    // Reported on every keystroke; the host never re-renders in response, so
    // the caret and IME composition stay untouched.
    input.addEventListener('input', () => ctx.setAnswer(input.value));
  },

  /**
   * Three comparison modes, in order of precedence: regular expression,
   * numeric tolerance, then normalised string equality against any of the
   * accepted answers.
   */
  grade(question, answer): Grade {
    const given = answer.trim();
    if (given === '') return binaryGrade(false);

    if (question.pattern !== undefined) {
      const flags = question.ignoreCase ? 'iu' : 'u';
      return binaryGrade(new RegExp(question.pattern, flags).test(given));
    }

    if (question.tolerance !== undefined) {
      const givenNumber = parseNumber(given);
      if (givenNumber === null) return binaryGrade(false);
      return binaryGrade(
        question.answer.some((accepted) => {
          const expected = parseNumber(accepted);
          return expected !== null && Math.abs(expected - givenNumber) <= question.tolerance!;
        }),
      );
    }

    const normalized = normalizeText(given, question.ignoreCase);
    return binaryGrade(
      question.answer.some((accepted) => normalizeText(accepted, question.ignoreCase) === normalized),
    );
  },

  describe(question, answer): ReviewDescription {
    return {
      expected: question.pattern ?? question.answer.join(' / '),
      given: answer.trim(),
    };
  },

  aiSchema(): JsonSchema {
    return {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'text', 'answer', 'explanation'],
      properties: {
        type: typeLiteral('text'),
        text: { type: 'string' },
        answer: {
          type: 'array',
          items: { type: 'string' },
          description: 'Every acceptable spelling, including common synonyms and abbreviations.',
        },
        explanation: { type: 'string' },
      },
    };
  },

  aiHint: () =>
    'text: the answer must be a single word or short phrase with an unambiguous wording. List every acceptable spelling. Never use this type when the answer could be phrased many ways.',
};
