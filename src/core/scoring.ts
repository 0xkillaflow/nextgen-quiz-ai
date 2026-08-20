import type { Grade, Question, Quiz } from './model';

/** Per-question outcome, paired back up with the question it belongs to. */
export interface GradedQuestion {
  readonly question: Question;
  readonly grade: Grade;
}

/** The aggregate result of one attempt. */
export interface QuizResult {
  /** Sum of `grade.score * question.points`. */
  readonly earned: number;
  /** Sum of `question.points`. */
  readonly total: number;
  /** `earned / total`, or 0 for an empty quiz. */
  readonly ratio: number;
  /** Count of fully correct questions. */
  readonly correctCount: number;
  readonly questionCount: number;
  readonly grades: readonly GradedQuestion[];
}

/**
 * Aggregates per-question grades into a weighted quiz result.
 *
 * Weighting by `points` rather than counting questions means a five-pair
 * matching question can be worth more than a two-option multiple choice, which
 * is what quiz authors expect.
 */
export function scoreQuiz(quiz: Quiz, grades: ReadonlyMap<string, Grade>): QuizResult {
  let earned = 0;
  let total = 0;
  let correctCount = 0;
  const collected: GradedQuestion[] = [];

  for (const question of quiz.questions) {
    const grade = grades.get(question.id) ?? { score: 0, correct: false };
    earned += grade.score * question.points;
    total += question.points;
    if (grade.correct) correctCount++;
    collected.push({ question, grade });
  }

  return {
    earned,
    total,
    ratio: total > 0 ? earned / total : 0,
    correctCount,
    questionCount: quiz.questions.length,
    grades: collected,
  };
}

/** Formats a ratio as a whole-number percentage, e.g. `83%`. */
export function formatPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}
