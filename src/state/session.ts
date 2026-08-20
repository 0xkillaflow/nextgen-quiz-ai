import type { AiVerdict, Grade, Question, Quiz } from '../core/model';
import type { QuestionTypeRegistry } from '../core/registry';
import { createRng, hashString, shuffled, type Rng } from '../core/rng';
import { scoreQuiz, type QuizResult } from '../core/scoring';

/** Where an attempt currently stands. */
export type SessionStatus = 'answering' | 'finished';

/**
 * One attempt at one quiz: the learner's answers, what has been revealed so
 * far, and the display order.
 *
 * Purely in memory. Only the *outcome* of a finished attempt is persisted, by
 * {@link AttemptStore} — half-finished answers are not worth the write
 * amplification or the risk of resurrecting stale state days later.
 */
export class QuizSession {
  /** Questions in display order, fixed for the lifetime of the attempt. */
  readonly questions: readonly Question[];

  private readonly answers = new Map<string, unknown>();
  private readonly revealed = new Set<string>();
  /**
   * AI marking, keyed by question id.
   *
   * Kept beside the answers rather than inside them: a verdict is not
   * something the learner typed, and every question type would otherwise have
   * to widen its answer shape to carry a comment it never asked for.
   */
  private readonly reviews = new Map<string, AiVerdict>();
  private readonly seed: number;

  constructor(
    readonly quiz: Quiz,
    private readonly registry: QuestionTypeRegistry,
    /** Distinguishes repeat attempts, so shuffling differs between them. */
    attemptNonce: string = String(Date.now()),
  ) {
    this.seed = hashString(`${quiz.id}:${attemptNonce}`);
    const rng = createRng(this.seed);
    this.questions = quiz.shuffleQuestions ? shuffled(quiz.questions, rng) : quiz.questions.slice();

    for (const question of quiz.questions) {
      const handler = this.registry.require(question.type);
      const recorded = quiz.locked ? quiz.given?.[question.id] : undefined;
      this.answers.set(
        question.id,
        recorded === undefined ? handler.emptyAnswer(question) : handler.parseAnswer(recorded, question),
      );
    }

    if (quiz.locked) {
      for (const [id, raw] of Object.entries(quiz.reviews ?? {})) {
        const verdict = parseVerdict(raw);
        if (verdict) this.reviews.set(id, verdict);
      }
      // An archived attempt opens in its final state: there is nothing left to
      // answer, and every question already has a verdict.
      this.revealAll();
    }
  }

  /**
   * The answers in the form they are archived in.
   *
   * Every question type keeps its answer as plain JSON-compatible data — that
   * is a deliberate constraint of {@link QuestionType.emptyAnswer}, and it is
   * what lets a snapshot be written without any per-type serialisation code.
   */
  answerSnapshot(): Record<string, unknown> {
    return Object.fromEntries(this.answers);
  }

  /** A per-question RNG, so one question's shuffle cannot shift another's. */
  rngFor(question: Question): Rng {
    return createRng(this.seed ^ hashString(question.id));
  }

  /** The AI verdicts, in the form they are archived in. */
  reviewSnapshot(): Record<string, AiVerdict> {
    return Object.fromEntries(this.reviews);
  }

  answerOf(question: Question): unknown {
    return this.answers.get(question.id);
  }

  reviewOf(question: Question): AiVerdict | undefined {
    return this.reviews.get(question.id);
  }

  /** Files the marking for one question, ahead of revealing it. */
  setReviews(verdicts: Readonly<Record<string, AiVerdict>>): void {
    for (const [id, verdict] of Object.entries(verdicts)) this.reviews.set(id, verdict);
  }

  setAnswer(question: Question, answer: unknown): void {
    this.answers.set(question.id, answer);
  }

  isAnswered(question: Question): boolean {
    return this.registry.require(question.type).isAnswered(question, this.answerOf(question));
  }

  /** How many questions have something gradeable in them. */
  answeredCount(): number {
    return this.questions.filter((question) => this.isAnswered(question)).length;
  }

  isRevealed(question: Question): boolean {
    return this.revealed.has(question.id);
  }

  /** Reveals one question — used by `checkMode: immediate`. */
  reveal(question: Question): void {
    this.revealed.add(question.id);
  }

  /** Reveals everything — used by the "Check answers" button. */
  revealAll(): void {
    for (const question of this.questions) this.revealed.add(question.id);
  }

  get status(): SessionStatus {
    return this.revealed.size === this.questions.length ? 'finished' : 'answering';
  }

  /** Grades a single question on demand. Cheap, and always current. */
  gradeOf(question: Question): Grade {
    return this.registry.require(question.type).grade(question, this.answerOf(question), {
      partialCredit: this.quiz.partialCredit,
      review: this.reviews.get(question.id),
    });
  }

  /** The weighted result of the attempt so far. */
  result(): QuizResult {
    const grades = new Map<string, Grade>();
    for (const question of this.quiz.questions) grades.set(question.id, this.gradeOf(question));
    return scoreQuiz(this.quiz, grades);
  }
}

/**
 * Reads one archived verdict, dropping anything that is not one.
 *
 * A journal is an ordinary note the user can edit, so this is untrusted input
 * in exactly the way {@link QuestionType.parseAnswer} is.
 */
function parseVerdict(raw: unknown): AiVerdict | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const { score, feedback } = raw as { score?: unknown; feedback?: unknown };
  if (typeof score !== 'number' || !Number.isFinite(score)) return null;
  return {
    score: Math.max(0, Math.min(1, score)),
    feedback: typeof feedback === 'string' ? feedback : '',
  };
}
