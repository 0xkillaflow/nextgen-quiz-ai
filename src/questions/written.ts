import { binaryGrade, partialGrade, type BaseQuestion, type Grade } from '../core/model';
import { typeLiteral } from '../core/question-type';
import type {
  JsonSchema,
  ParseContext,
  QuestionType,
  RenderContext,
  ReviewDescription,
} from '../core/question-type';
import { optNumber, optString, reqString } from '../core/validate';

/**
 * An open task with no answer key: write, rephrase, correct, explain.
 *
 * The only built-in type whose grade does not come from comparing the answer
 * with something written in the block — there is no single right wording for
 * "rewrite this in the passive voice", which is exactly why the type exists.
 * The model marks it against {@link criteria}, and the parser therefore forces
 * `aiReview` on for any quiz containing one.
 */
export interface WrittenQuestion extends BaseQuestion {
  readonly type: 'written';
  /** What a good answer has to do. This is what the model marks against. */
  readonly criteria: string;
  /** An example of a good answer, revealed after checking. */
  readonly sample?: string;
  readonly placeholder?: string;
}

/** The raw text the learner wrote. */
export type WrittenAnswer = string;

/**
 * ```yaml
 * - type: written
 *   text: Rewrite this in the passive voice — "The cat ate the fish."
 *   criteria: Passive voice, same tense, meaning unchanged.
 *   sample: The fish was eaten by the cat.
 * ```
 */
export const writtenType: QuestionType<WrittenQuestion, WrittenAnswer> = {
  type: 'written',
  label: 'Written answer',
  needsAiReview: true,

  parse(raw, ctx: ParseContext): WrittenQuestion {
    return {
      id: ctx.id,
      type: 'written',
      text: String(raw.text),
      explanation: raw.explanation === undefined ? undefined : String(raw.explanation),
      points: optNumber(raw, 'points', ctx.path, ctx.defaults.points),
      // Required, unlike every other optional field here: without it the model
      // is left to invent its own standard, and the same answer can be marked
      // differently on two attempts.
      criteria: reqString(raw, 'criteria', ctx.path),
      sample: optString(raw, 'sample', ctx.path),
      placeholder: optString(raw, 'placeholder', ctx.path),
    };
  },

  emptyAnswer: () => '',

  parseAnswer(raw): WrittenAnswer {
    return typeof raw === 'string' ? raw : typeof raw === 'number' ? String(raw) : '';
  },

  isAnswered: (_question, answer) => answer.trim() !== '',

  render(ctx: RenderContext<WrittenQuestion, WrittenAnswer>): void {
    const wrapper = ctx.el.createDiv({ cls: 'ngq-written' });
    const field = wrapper.createEl('textarea', {
      cls: 'ngq-written-field',
      attr: {
        rows: '4',
        placeholder: ctx.question.placeholder ?? '',
        spellcheck: 'true',
      },
    });
    field.value = ctx.answer;
    field.disabled = ctx.revealed;

    if (ctx.revealed) {
      wrapper.addClass(ctx.grade?.correct ? 'is-correct' : 'is-wrong');
      // The criteria are shown alongside the sample rather than instead of it:
      // seeing one good answer without knowing what made it good teaches the
      // sentence, not the rule.
      const expected = wrapper.createDiv({ cls: 'ngq-expected' });
      expected.createSpan({ cls: 'ngq-expected-label', text: 'Criteria: ' });
      expected.createSpan({ text: ctx.question.criteria });
      if (ctx.question.sample) {
        const sample = wrapper.createDiv({ cls: 'ngq-expected' });
        sample.createSpan({ cls: 'ngq-expected-label', text: 'Sample answer: ' });
        ctx.renderMarkdown(ctx.question.sample, sample.createSpan());
      }
      return;
    }

    field.addEventListener('input', () => ctx.setAnswer(field.value));
  },

  /**
   * Reads the grade straight off the AI verdict.
   *
   * No verdict means no grade: an archived attempt from before marking
   * existed, or a review that never came back. Zero is the honest answer —
   * the view refuses to reveal a question whose review failed, so the case
   * only arises for archives.
   */
  grade(_question, answer, { partialCredit, review }): Grade {
    if (answer.trim() === '' || !review) return binaryGrade(false);
    return partialCredit ? partialGrade(review.score) : binaryGrade(review.score >= 1);
  },

  describe(question, answer): ReviewDescription {
    const expected = question.sample
      ? `${question.criteria}\nExample of a good answer: ${question.sample}`
      : question.criteria;
    return { expected, given: answer.trim() };
  },

  aiSchema(): JsonSchema {
    return {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'text', 'criteria', 'sample', 'explanation'],
      properties: {
        type: typeLiteral('written'),
        text: { type: 'string' },
        criteria: {
          type: 'string',
          description:
            'What a good answer must do, as one or two checkable statements. This is the only thing the answer will be marked against.',
        },
        sample: { type: 'string', description: 'One example of a good answer.' },
        explanation: { type: 'string' },
      },
    };
  },

  aiHint: () =>
    'written: an open task the learner types out — rewrite this sentence, correct the mistakes in it, explain the difference in your own words. Use it where many phrasings are right, never where a single word answers the question (use `text` for that). Always state the criteria that make an answer correct.',
};
