import type { BaseQuestion, Grade, GradeOptions } from './model';
import type { Rng } from './rng';

/**
 * A minimal JSON Schema fragment, as accepted by OpenAI structured outputs.
 * Typed loosely on purpose — the shape is dictated by the provider, not by us.
 */
export type JsonSchema = Record<string, unknown>;

/**
 * The discriminator subschema for a question type.
 *
 * Strict structured outputs require *every* subschema to declare a `type`, so
 * a bare `{ const: 'single' }` is rejected outright — the constraint has to be
 * spelled as a single-member `enum` on a typed string. Exported so that each
 * question type states its discriminator the same way instead of rediscovering
 * this the next time one is added.
 */
export function typeLiteral(type: string): JsonSchema {
  return { type: 'string', enum: [type] };
}

/** One question's answer key and the learner's attempt at it, as prose. */
export interface ReviewDescription {
  /** The correct answer, or — for an open task — the criteria to mark against. */
  readonly expected: string;
  /** What the learner actually gave. Empty string when they gave nothing. */
  readonly given: string;
}

/** Everything a question type needs in order to parse itself from YAML. */
export interface ParseContext {
  /** Zero-based position of the question inside the block. */
  readonly index: number;
  /** Id assigned by the parser (`id:` from YAML, else `q{index+1}`). */
  readonly id: string;
  /** Dotted path used in error messages, e.g. `questions[2]`. */
  readonly path: string;
  /** Quiz-level defaults the question may inherit. */
  readonly defaults: { readonly points: number };
}

/**
 * Everything a question type needs in order to render itself.
 *
 * Render contract: the host calls {@link QuestionType.render} once per *phase*
 * — when the card first appears, and again when it flips to revealed. It does
 * **not** re-render on every keystroke, because that would steal focus from
 * text inputs. A strategy that needs live visual feedback (matching, for
 * instance) updates its own DOM directly and reports the new value through
 * {@link setAnswer}.
 */
export interface RenderContext<Q extends BaseQuestion, A> {
  readonly question: Q;
  /** Current answer, as last reported through {@link setAnswer}. */
  readonly answer: A;
  /** Container to draw into. Already empty. */
  readonly el: HTMLElement;
  /** True once the question has been checked: show the outcome, lock input. */
  readonly revealed: boolean;
  /** Present only when `revealed` is true. */
  readonly grade?: Grade;
  /** Whether the quiz asked for option shuffling. */
  readonly shuffleOptions: boolean;
  /** Seeded per question, so the display order is stable within an attempt. */
  readonly rng: Rng;
  /** Renders Markdown (inline formatting, LaTeX, wikilinks) into `target`. */
  renderMarkdown(source: string, target: HTMLElement): void;
  /** Reports a new answer to the session. Never triggers a re-render. */
  setAnswer(answer: A): void;
}

/**
 * The single extension point of the plugin: one object per question type,
 * owning its parsing, rendering, grading and AI schema.
 *
 * Adding a fifth type means writing one file in `src/questions/` and adding one
 * line to `registerBuiltinQuestionTypes`. No other module changes.
 *
 * @typeParam Q - the concrete question interface this type parses to
 * @typeParam A - the shape of the learner's in-progress answer
 */
export interface QuestionType<Q extends BaseQuestion = BaseQuestion, A = unknown> {
  /** Registry key; the value of `type:` in YAML. */
  readonly type: string;

  /** Human-readable label for settings and the AI generation dialog. */
  readonly label: string;

  /**
   * Validates a raw YAML mapping and produces a domain object.
   *
   * @throws {QuizParseError} with a field path when the data is invalid. The
   * parser catches this per question, so one bad question does not kill the
   * whole block.
   */
  parse(raw: Record<string, unknown>, ctx: ParseContext): Q;

  /** The neutral "nothing answered yet" value. Must be pure. */
  emptyAnswer(question: Q): A;

  /**
   * Rebuilds an answer from stored data — the inverse of whatever
   * {@link render} reports through `setAnswer`.
   *
   * Required rather than optional: a type that cannot read back what it wrote
   * cannot appear in a history snapshot. The input is untrusted (journals are
   * ordinary notes the user can edit), so anything unrecognised must degrade to
   * {@link emptyAnswer} rather than throw — a corrupt archive should render as
   * an unanswered question, not break the note.
   */
  parseAnswer(raw: unknown, question: Q): A;

  /** True when the learner has supplied something gradeable. */
  isAnswered(question: Q, answer: A): boolean;

  /** Draws the question. See the render contract on {@link RenderContext}. */
  render(ctx: RenderContext<Q, A>): void;

  /**
   * Grades an answer. Pure and DOM-free — this is the part that gets unit
   * tested, and the part the SRS scheduler ultimately depends on.
   *
   * Still pure with AI marking in play: the verdict arrives as data on
   * {@link GradeOptions}, fetched by the view before grading starts, so
   * nothing here ever waits on a network call.
   */
  grade(question: Q, answer: A, options: GradeOptions): Grade;

  /**
   * True when this type has no answer key of its own and cannot produce a
   * grade without {@link GradeOptions.review}.
   *
   * Set on `written` and on nothing else. The parser reads it to force
   * {@link Quiz.aiReview} on, and the Generate dialog reads it to hide the
   * type until AI marking is switched on — a type nobody can grade must not be
   * offerable in a quiz that will never call the model.
   */
  readonly needsAiReview?: boolean;

  /**
   * Restates the expected and the given answer as plain text, for the AI
   * reviewer.
   *
   * The reviewer sends a prompt, not a data structure, so each type says what
   * its answer *means* rather than leaking `{"0":1,"1":0}` into a request.
   * Optional so a third-party type still works; see `describeAnswer` in
   * `ai/review-answers` for what it falls back to.
   */
  describe?(question: Q, answer: A): ReviewDescription;

  /** JSON Schema fragment describing this type to the LLM. */
  aiSchema(): JsonSchema;

  /** One or two sentences telling the LLM when and how to use this type. */
  aiHint(): string;

  /**
   * Overrides the badge text for a partially-correct answer (`grade.score >
   * 0` but not `grade.correct`). Absent means the generic percentage badge.
   *
   * Most types have nothing more specific to say than "how close", which the
   * percentage already conveys. Multi-choice is the exception: "how many of
   * the N correct options did you get" is more informative than a percentage
   * derived from a hits-minus-misses formula the learner never sees.
   */
  partialLabel?(question: Q, answer: A): string;
}
