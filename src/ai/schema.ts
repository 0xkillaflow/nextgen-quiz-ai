import type { CheckMode } from '../core/model';
import type { JsonSchema } from '../core/question-type';
import type { AnyQuestionType } from '../core/registry';

/** Generation knobs surfaced in the dialog. */
export interface GenerationOptions {
  /** Written into the block's `title:`, and used to derive its `id:`. */
  readonly title: string;
  readonly count: number;
  readonly types: readonly string[];
  readonly difficulty: 'easy' | 'medium' | 'hard';
  /** Empty string means "match the source text". */
  readonly language: string;
  /**
   * Written into the generated block's `checkMode:` key. Chosen per
   * generation rather than from one plugin-wide default, since different
   * quizzes reasonably want different answer-checking behaviour.
   */
  readonly checkMode: CheckMode;
  /**
   * Written into the block's `shuffleQuestions:` / `shuffleOptions:` keys.
   * Like `checkMode`, never sent to the model: these describe how the quiz is
   * played, not what it should contain.
   */
  readonly shuffleQuestions: boolean;
  readonly shuffleOptions: boolean;
  /**
   * Written into the block's `aiReview:` key, and decisive while generating:
   * question types that only an AI can grade are offered to the model only
   * when this is on.
   */
  readonly aiReview: boolean;
  /**
   * Free-text instructions from the user, appended to every request.
   *
   * Per generation rather than in settings because it is where the *subject*
   * is talked about — "focus on the exceptions", "quote the original German
   * terms" — and that changes with every note.
   */
  readonly extraPrompt: string;
}

/**
 * Assembles the response schema from whatever question types are enabled.
 *
 * Each type contributes its own fragment, so a new type becomes generatable the
 * moment it is registered — there is no central schema to keep in sync.
 */
export function buildQuizSchema(types: readonly AnyQuestionType[]): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['questions'],
    properties: {
      questions: {
        type: 'array',
        items: { anyOf: types.map((type) => type.aiSchema()) },
      },
    },
  };
}

/**
 * The standing instructions, independent of the source text.
 *
 * Editable in settings, which is why it is a plain string rather than code:
 * what makes a good question is a matter of taste, and the user's taste beats
 * ours. What it does *not* include is the list of question types — that is
 * derived from what is registered and enabled, so a hand-edited copy of it
 * would go stale the moment a type was switched off.
 */
export const DEFAULT_SYSTEM_PROMPT = [
  'You write quiz questions that test whether someone has understood a piece of source material.',
  '',
  'Rules:',
  '- Ask only about things stated in the source. Never introduce outside facts.',
  '- Test understanding, not recall of exact phrasing. Avoid questions answerable by matching words.',
  '- Each question must stand alone. Never write "according to the text above" or refer to other questions.',
  '- Wrong options must be plausible to someone who half-learned the material, never filler or jokes.',
  '- Keep every explanation to one or two sentences saying *why* the answer is right.',
  '- Cover different parts of the source rather than clustering on one section.',
].join('\n');

/**
 * Assembles the standing instructions.
 *
 * @param template - the user's own rules; blank falls back to
 * {@link DEFAULT_SYSTEM_PROMPT}, so clearing the setting restores the default
 * rather than sending an empty instruction turn.
 */
export function buildSystemPrompt(
  types: readonly AnyQuestionType[],
  template: string = DEFAULT_SYSTEM_PROMPT,
): string {
  return [
    template.trim() || DEFAULT_SYSTEM_PROMPT,
    '',
    'Question types available to you:',
    ...types.map((type) => `- ${type.aiHint()}`),
  ].join('\n');
}

/** The per-request instructions, wrapping the source text. */
export function buildUserPrompt(source: string, options: GenerationOptions, count: number): string {
  const difficulty = {
    easy: 'Aim at someone who has just read the material once: definitions and direct relationships.',
    medium: 'Aim at someone revising: require connecting two ideas from different parts of the source.',
    hard: 'Aim at someone who knows the basics: require applying the material to a case it does not state outright.',
  }[options.difficulty];

  return [
    `Write exactly ${count} questions from the source below.`,
    difficulty,
    options.language
      ? `Write the questions and explanations in ${options.language}.`
      : 'Write the questions in the same language as the source.',
    // Last before the source, so the user's own words are the most recent
    // instruction the model reads, and framed as an addition rather than a
    // replacement — the rules above still hold.
    ...(options.extraPrompt.trim()
      ? ['', 'Additional instructions from the user, on top of the rules above:', options.extraPrompt.trim()]
      : []),
    '',
    '--- SOURCE ---',
    source,
    '--- END SOURCE ---',
  ].join('\n');
}
