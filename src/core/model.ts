/**
 * The domain model.
 *
 * This module (and everything else under `core/`) deliberately imports nothing
 * from `obsidian`, so parsing, grading, scoring and scheduling stay unit
 * testable in plain Node.
 */

/** When the learner finds out whether an answer was right. */
export type CheckMode = 'immediate' | 'end';

/**
 * The fields every question shares.
 *
 * Concrete question types extend this interface inside `src/questions/*`. The
 * core intentionally does *not* declare a closed discriminated union of the
 * built-in types: doing so would mean editing the core every time a new type
 * is added, which is exactly what the registry exists to avoid. Narrow typing
 * lives at the leaves, inside each {@link QuestionType} implementation.
 */
export interface BaseQuestion {
  /** Stable within a quiz. Taken from `id:` in YAML, otherwise `q1`, `q2`, … */
  readonly id: string;
  /** Registry key, e.g. `single`, `multi`, `text`, `match`. */
  readonly type: string;
  /** Prompt shown to the learner. Rendered as Markdown. */
  readonly text: string;
  /** Optional rationale, revealed once the question has been checked. */
  readonly explanation?: string;
  /** Relative weight in the final score. Defaults to 1. */
  readonly points: number;
}

/**
 * A structural alias for "some question". Use the concrete interface (e.g.
 * `SingleChoiceQuestion`) wherever the type is actually known.
 */
export type Question = BaseQuestion;

/**
 * What the model said about one answer.
 *
 * Produced by `ai/review-answers`, consumed in two different ways: a type that
 * can grade itself (every built-in one but `written`) shows only the feedback,
 * while a type that cannot takes its whole grade from {@link score}. Keeping
 * both fields on one object is what lets a single request cover the whole quiz.
 */
export interface AiVerdict {
  /** Normalised to `0..1`. Only consulted for types that delegate grading. */
  readonly score: number;
  /** One or two sentences addressed to the learner. */
  readonly feedback: string;
}

/**
 * Everything grading may consult beyond the question and the answer.
 *
 * An object rather than a positional `partialCredit` flag because grading grew
 * a second input — the AI verdict — and a type that ignores it should not have
 * to name it.
 */
export interface GradeOptions {
  /** When false, anything short of perfect scores 0. */
  readonly partialCredit: boolean;
  /** Present once an AI review has come back for this question. */
  readonly review?: AiVerdict;
}

/** A parsed `quiz` code block, ready to be rendered. */
export interface Quiz {
  /**
   * Stable identity used to key attempt history and scheduling.
   *
   * Required, and never derived: a quiz's schedule, its journal and its record
   * in `data.json` all hang off this one string. Inferring it from the block's
   * text would mean a typo silently orphans months of review history.
   */
  readonly id: string;
  /** Required too — it is what names the journal note and the review row. */
  readonly title: string;
  readonly checkMode: CheckMode;
  /** Whether partially-correct answers earn a fractional score. */
  readonly partialCredit: boolean;
  readonly shuffleQuestions: boolean;
  readonly shuffleOptions: boolean;
  readonly questions: readonly Question[];
  /**
   * Whether every answer is sent to the model for marking and comment.
   *
   * One flag for the whole quiz rather than a per-question opt-in: a check is
   * one request covering every question, and "some questions are discussed,
   * others are not" is a distinction the learner never asked for. Forced on by
   * the parser when a question type cannot be graded without it.
   */
  readonly aiReview: boolean;
  /**
   * True for an archived snapshot: answers arrive pre-filled from {@link given},
   * every question starts revealed and no input is accepted. Set by
   * `readonly: true` in YAML.
   *
   * The field is not called `readonly` because that is a TypeScript modifier
   * and `readonly readonly: boolean` reads as a typo rather than a property.
   */
  readonly locked: boolean;
  /**
   * Recorded answers, keyed by question id, exactly as written to a history
   * journal. Only consulted when {@link locked}.
   */
  readonly given?: Readonly<Record<string, unknown>>;
  /**
   * Archived AI verdicts, keyed by question id, in the shape they were written
   * to the journal. Only consulted when {@link locked} — replaying an attempt
   * must show the marking the learner actually got, not a fresh one.
   */
  readonly reviews?: Readonly<Record<string, unknown>>;
}

/** The outcome of grading a single question. */
export interface Grade {
  /** Normalised to `0..1`. Fractional values only occur with partial credit. */
  readonly score: number;
  /** True only for a fully correct answer, regardless of partial credit. */
  readonly correct: boolean;
}

/** Convenience constructor for a binary grade. */
export function binaryGrade(correct: boolean): Grade {
  return { score: correct ? 1 : 0, correct };
}

/** Convenience constructor for a fractional grade, clamped to `0..1`. */
export function partialGrade(score: number): Grade {
  const clamped = Math.max(0, Math.min(1, score));
  return { score: clamped, correct: clamped >= 1 };
}
