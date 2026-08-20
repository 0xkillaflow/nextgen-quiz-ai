import type { ChatMessage } from '../ai/llm-provider';
import { toReviewItem, type ReviewItem } from '../ai/review-answers';
import type { AiVerdict, Question, Quiz } from '../core/model';
import type { QuestionTypeRegistry } from '../core/registry';
import { formatPercent, type QuizResult } from '../core/scoring';
import { QuizSession } from '../state/session';
import type { QuizRecord } from '../state/attempt-store';
import { t } from '../i18n/strings';
import {
  createButton,
  formatTime,
  fromNow,
  renderMarkdownInto,
  runFromButton,
  type MarkdownContext,
} from './dom';
import { QuestionCard, type QuestionCardChatDeps } from './question-card';

/** Collaborators a rendered quiz block needs. */
export interface QuizViewDeps {
  readonly markdown: MarkdownContext;
  readonly registry: QuestionTypeRegistry;
  /**
   * Called once an attempt is finished, with the result and the answers in
   * archivable form.
   *
   * The view knows nothing about where any of it is stored — scheduling,
   * journals and settings all live on the other side of this callback, which
   * is also why an archived snapshot can reuse the whole class by simply not
   * supplying one.
   *
   * The discussions held so far travel with it: a question can be asked about
   * before the quiz is graded, and those turns belong to this attempt.
   *
   * @returns the updated review record, so the footer can say when the quiz
   * comes back, or null when progress tracking is off
   */
  readonly onFinished?: (
    result: QuizResult,
    given: Record<string, unknown>,
    chats: Readonly<Record<string, readonly ChatMessage[]>>,
    reviews: Readonly<Record<string, AiVerdict>>,
  ) => QuizRecord | null;
  /**
   * Marks a batch of answers with the AI, for a quiz with `aiReview: true`.
   *
   * Absent means no provider is wired up, in which case marking is skipped
   * rather than blocking the check — a quiz whose questions all grade
   * themselves still works offline. Questions that *cannot* grade themselves
   * simply score zero, which the parse-time `aiReview` flag makes rare.
   *
   * Rejections are shown to the learner with the check button live again, so
   * a failed request costs a click rather than the attempt.
   */
  readonly review?: (items: readonly ReviewItem[]) => Promise<Record<string, AiVerdict>>;
  /** Opens this quiz's attempt journal. Absent when journals are switched off. */
  readonly openHistory?: () => void;
  /**
   * Draws the score/meter panel once the attempt is finished. Defaults to
   * true; the history view turns it off, since its own stepper bar already
   * states the score and correct count for the attempt on screen.
   */
  readonly showSummary?: boolean;
  /**
   * Answers a chat turn about one question: the running conversation goes in
   * (the caller's own new message already appended), the reply comes back.
   * Absent means no AI provider is wired up (e.g. tests) — the chat panel is
   * simply not drawn.
   */
  readonly chat?: (question: Question, history: readonly ChatMessage[]) => Promise<string>;
  /**
   * Discussions to open with, keyed by question id. Set by the history view,
   * which replays an archived attempt including what was asked about it.
   */
  readonly chats?: Readonly<Record<string, readonly ChatMessage[]>>;
  /**
   * Called after a chat turn lands on an attempt that is already *finished* —
   * that is, one the host has already filed away. Turns from before then reach
   * the host through {@link onFinished} instead, so nothing is written twice
   * and nothing is written before there is an attempt to attach it to.
   */
  readonly onChatChanged?: (chats: Readonly<Record<string, readonly ChatMessage[]>>) => void;
}

/**
 * Orchestrates one `quiz` code block: header, question cards, footer.
 *
 * It owns the attempt lifecycle — answering, checking, scoring, scheduling the
 * next review, restarting — and delegates everything about *what* a question
 * is to the registry.
 */
export class QuizView {
  private session: QuizSession;
  private attempt = 0;
  private lastRecord: QuizRecord | null = null;
  private progressEl: HTMLElement | null = null;

  /**
   * Chat state, keyed by question id. Kept here, outside {@link QuestionCard},
   * so it survives the full re-render that revealing a *different* question
   * triggers — that render rebuilds every card from scratch. Cleared on
   * {@link retry}, since a new attempt is a clean slate.
   */
  private readonly chatHistories = new Map<string, ChatMessage[]>();

  constructor(
    private readonly root: HTMLElement,
    private readonly quiz: Quiz,
    private readonly deps: QuizViewDeps,
  ) {
    this.session = new QuizSession(quiz, deps.registry, String(this.attempt));
    for (const [id, history] of Object.entries(deps.chats ?? {})) {
      this.chatHistories.set(id, [...history]);
    }
  }

  /** Draws the whole block. Called on mount and after every phase change. */
  render(): void {
    this.root.empty();
    this.root.addClass('ngq-quiz');
    this.root.toggleClass('is-locked', this.quiz.locked);
    this.root.dataset.checkMode = this.quiz.checkMode;

    this.renderHeader();

    const list = this.root.createDiv({ cls: 'ngq-questions' });
    const card = new QuestionCard({
      markdown: this.deps.markdown,
      registry: this.deps.registry,
      session: this.session,
      onAnswerChange: () => this.refreshProgress(),
      onReveal: (question) => this.revealOne(question),
      chat: this.chatDeps(),
    });
    this.session.questions.forEach((question, index) => card.render(list, question, index + 1));

    this.renderFooter();
  }

  /**
   * Adapts the flat `(question, history) => reply` callback to per-question
   * state.
   *
   * Present without a callback when an archived attempt carries discussions:
   * there is nothing to ask, but there is something to show.
   */
  private chatDeps(): QuestionCardChatDeps | undefined {
    const ask = this.deps.chat;
    if (!ask && this.chatHistories.size === 0) return undefined;
    return {
      historyOf: (id) => this.chatHistories.get(id) ?? [],
      setHistory: (id, history) => {
        this.chatHistories.set(id, [...history]);
        if (this.session.status === 'finished') this.deps.onChatChanged?.(this.chatSnapshot());
      },
      ...(ask ? { ask } : {}),
    };
  }

  /** Every discussion held during this attempt, in the form the host archives. */
  private chatSnapshot(): Record<string, readonly ChatMessage[]> {
    return Object.fromEntries(this.chatHistories);
  }

  private renderHeader(): void {
    const header = this.root.createDiv({ cls: 'ngq-header' });
    if (this.quiz.title) {
      renderMarkdownInto(this.deps.markdown, this.quiz.title, header.createDiv({ cls: 'ngq-title' }));
    }
    this.progressEl = header.createDiv({ cls: 'ngq-progress' });
    this.refreshProgress();
  }

  private refreshProgress(): void {
    if (!this.progressEl) return;
    const total = this.session.questions.length;
    this.progressEl.setText(
      this.session.status === 'finished'
        ? `${this.session.result().correctCount}/${total} ${t('correctCount')}`
        : `${t('answered')} ${this.session.answeredCount()}/${total}`,
    );
  }

  private renderFooter(): void {
    if (this.session.status === 'finished') {
      if (this.deps.showSummary === false) return;
      this.renderResult(this.root.createDiv({ cls: 'ngq-footer' }));
      return;
    }

    if (this.quiz.locked) return;

    const footer = this.root.createDiv({ cls: 'ngq-footer' });

    if (this.quiz.checkMode === 'end') {
      // Deliberately always enabled: submitting a partly-finished quiz is a
      // legitimate choice, and an unanswered question simply scores zero.
      const button = createButton(footer, t('checkAnswers'), { cta: true });
      const error = footer.createDiv({ cls: 'ngq-check-error' });
      button.addEventListener('click', () => {
        void runFromButton(button, t('checking'), error, () => this.checkAll());
      });
    }
  }

  /**
   * The end-of-attempt summary: score, a meter, the retry action and when the
   * quiz comes back.
   *
   * Grouped into one panel rather than left as three loose lines in the
   * footer — the score, the tally and the review date are one thought, and
   * strung across a bare row they read as unrelated debris.
   */
  private renderResult(parent: HTMLElement): void {
    const result = this.session.result();
    const panel = parent.createDiv({ cls: 'ngq-summary' });
    panel.addClass(result.ratio >= 0.8 ? 'is-good' : result.ratio >= 0.5 ? 'is-mixed' : 'is-poor');

    const top = panel.createDiv({ cls: 'ngq-summary-top' });
    const score = top.createDiv({ cls: 'ngq-summary-score' });
    score.createSpan({ cls: 'ngq-summary-value', text: formatPercent(result.ratio) });
    score.createSpan({
      cls: 'ngq-summary-detail',
      text: `${result.correctCount}/${result.questionCount} ${t('correctCount')}`,
    });
    // An archive is a record of what happened; there is nothing to retry.
    if (!this.quiz.locked) createButton(top, t('retry'), { onClick: () => this.retry() });

    // The width goes in as a custom property so the stylesheet keeps every
    // visual decision about the meter, including how it animates.
    const meter = panel.createDiv({ cls: 'ngq-meter' });
    meter
      .createDiv({ cls: 'ngq-meter-fill' })
      .style.setProperty('--ngq-fill', `${Math.round(result.ratio * 100)}%`);

    const foot = panel.createDiv({ cls: 'ngq-summary-foot' });
    if (this.lastRecord) {
      const due = this.lastRecord.srs.dueAt;
      foot.createSpan({
        cls: 'ngq-next-review',
        text: `${t('nextReview')} ${fromNow(due)} · ${formatTime(due)}`,
      });
    }

    const openHistory = this.deps.openHistory;
    if (openHistory && !this.quiz.locked) {
      const link = foot.createEl('a', { cls: 'ngq-history-link', text: `${t('history')} →` });
      link.addEventListener('click', (event) => {
        event.preventDefault();
        openHistory();
      });
    }
  }

  /**
   * `checkMode: immediate` — one question at a time.
   *
   * Rejects when marking fails, which is what leaves the question unrevealed
   * and its Check button live: the learner has answered, and a failed request
   * must not be allowed to turn that into a wrong answer.
   */
  private async revealOne(question: Question): Promise<void> {
    await this.runReview([question]);
    this.session.reveal(question);
    if (this.session.status === 'finished') this.finish();
    this.render();
  }

  /** `checkMode: end` — grade everything at once. */
  private async checkAll(): Promise<void> {
    await this.runReview(this.session.questions);
    this.session.revealAll();
    this.finish();
    this.render();
  }

  /**
   * Marks the given questions with the AI, if this quiz asked for it.
   *
   * Everything the model needs is assembled here, from the answers as they
   * stand — grading itself never waits on anything, and stays the pure
   * function the tests exercise.
   */
  private async runReview(questions: readonly Question[]): Promise<void> {
    const review = this.deps.review;
    if (!this.quiz.aiReview || !review) return;

    const items = questions.map((question) =>
      toReviewItem(
        this.deps.registry.require(question.type),
        question,
        this.session.answerOf(question),
      ),
    );
    this.session.setReviews(await review(items));
  }

  /**
   * Records the finished attempt and advances the review schedule.
   *
   * Only whole attempts are persisted; a half-answered quiz that the learner
   * walks away from should not affect scheduling.
   */
  private finish(): void {
    if (this.quiz.locked) return;
    this.lastRecord =
      this.deps.onFinished?.(
        this.session.result(),
        this.session.answerSnapshot(),
        this.chatSnapshot(),
        this.session.reviewSnapshot(),
      ) ?? null;
  }

  private retry(): void {
    this.attempt++;
    this.lastRecord = null;
    this.session = new QuizSession(this.quiz, this.deps.registry, String(this.attempt));
    this.chatHistories.clear();
    this.render();
  }
}
