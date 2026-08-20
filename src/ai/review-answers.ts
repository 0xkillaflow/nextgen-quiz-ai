import type { AiVerdict, Question } from '../core/model';
import type { JsonSchema } from '../core/question-type';
import type { AnyQuestionType } from '../core/registry';
import { LlmError, type LlmProvider } from './llm-provider';

/** One answer put in front of the model. */
export interface ReviewItem {
  /** Question id, echoed back so verdicts can be matched to questions. */
  readonly id: string;
  /** The prompt the learner answered. */
  readonly prompt: string;
  /** The answer key, or the criteria for an open task. */
  readonly expected: string;
  /** What the learner gave. Empty when they gave nothing. */
  readonly given: string;
  /**
   * True when the model's score decides the grade, false when the quiz has
   * already graded the answer itself and only wants a comment.
   */
  readonly open: boolean;
}

/**
 * Restates one answered question for the reviewer.
 *
 * The fallback exists so that a question type written by someone else still
 * gets sensible marking: its answer goes over as JSON, which reads poorly but
 * is far better than sending nothing and having the model mark blind.
 */
export function toReviewItem(
  handler: AnyQuestionType,
  question: Question,
  answer: unknown,
): ReviewItem {
  const described = handler.describe?.(question, answer);
  return {
    id: question.id,
    prompt: question.text,
    expected: described?.expected ?? '',
    given: described?.given ?? JSON.stringify(answer ?? ''),
    open: handler.needsAiReview === true,
  };
}

/** The standing instructions for marking. */
export function buildReviewSystemPrompt(language: string): string {
  return [
    "You mark a learner's answers to a quiz they have just taken, and comment on each one.",
    '',
    'Rules:',
    '- Mark only what the question actually asked for. Never penalise spelling, capitalisation or punctuation unless the question was about them.',
    '- `score` runs from 0 to 1. Use 1 for an answer that fully meets the criteria, 0 for one that does not meet them at all, and values in between for a partly correct answer.',
    '- Some questions are marked as "already graded". Their score is ignored, so do not argue with the marking: say briefly why the given answer is right or wrong, and what the learner should remember.',
    '- `feedback` opens by naming the rule, concept or topic the question is testing, then explains — against that rule — why the learner\'s answer is right or wrong. Two to four sentences, addressed to the learner as "you". Be specific about their answer; never restate the question.',
    '- An empty answer scores 0. Say what a correct answer would have needed.',
    language
      ? `- Write every comment in ${language}.`
      : '- Write every comment in the language the question is written in.',
  ].join('\n');
}

/** The per-request payload: every answered question, in one prompt. */
export function buildReviewUserPrompt(items: readonly ReviewItem[]): string {
  const blocks = items.map((item) =>
    [
      `--- QUESTION id=${item.id} (${item.open ? 'you decide the score' : 'already graded — comment only'})`,
      `Question: ${item.prompt}`,
      item.expected ? `${item.open ? 'Criteria' : 'Correct answer'}: ${item.expected}` : '',
      `Learner's answer: ${item.given === '' ? '(nothing)' : item.given}`,
    ]
      .filter((line) => line !== '')
      .join('\n'),
  );

  return [
    `Mark the ${items.length} answer(s) below. Return exactly one verdict per question, using the same id.`,
    '',
    ...blocks,
  ].join('\n\n');
}

function reviewSchema(): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['verdicts'],
    properties: {
      verdicts: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'score', 'feedback'],
          properties: {
            id: { type: 'string' },
            score: { type: 'number' },
            feedback: { type: 'string' },
          },
        },
      },
    },
  };
}

/**
 * Marks a batch of answers in one request.
 *
 * One call per check rather than one per question: a ten-question quiz would
 * otherwise be ten round trips the learner waits through in series, and the
 * model marks more consistently when it sees the whole attempt at once.
 *
 * @throws {LlmError} when the response is unusable, including when a question
 * that *only* the model can grade came back without a verdict. Failing loudly
 * is deliberate — the alternative is silently scoring an open answer zero.
 */
export async function reviewAnswers(
  provider: LlmProvider,
  items: readonly ReviewItem[],
  options: { readonly language: string },
): Promise<Record<string, AiVerdict>> {
  if (items.length === 0) return {};

  const response = await provider.complete({
    system: buildReviewSystemPrompt(options.language),
    user: buildReviewUserPrompt(items),
    schema: reviewSchema(),
    schemaName: 'quiz_review',
    // Marking is an interactive cost the learner waits on, like the chat, not
    // a one-off batch job like generation — so it runs on the chat model.
    profile: 'chat',
  });

  const verdicts = parseVerdicts(response);
  for (const item of items) {
    if (item.open && !verdicts[item.id]) {
      throw new LlmError('The model did not mark every question. Try again.');
    }
  }
  return verdicts;
}

/** Reads the verdict list, ignoring anything malformed or unasked-for. */
function parseVerdicts(response: unknown): Record<string, AiVerdict> {
  const raw = (response as { verdicts?: unknown }).verdicts;
  if (!Array.isArray(raw)) throw new LlmError('The model returned no marking.');

  const verdicts: Record<string, AiVerdict> = {};
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { id, score, feedback } = entry as { id?: unknown; score?: unknown; feedback?: unknown };
    if (typeof id !== 'string' || id === '') continue;
    verdicts[id] = {
      score:
        typeof score === 'number' && Number.isFinite(score) ? Math.max(0, Math.min(1, score)) : 0,
      feedback: typeof feedback === 'string' ? feedback : '',
    };
  }
  return verdicts;
}
