import type { ChatMessage } from '../ai/llm-provider';
import type { Grade, Question } from '../core/model';
import type { AnyQuestionType, QuestionTypeRegistry } from '../core/registry';
import type { RenderContext } from '../core/question-type';
import { formatPercent } from '../core/scoring';
import type { QuizSession } from '../state/session';
import { t } from '../i18n/strings';
import { createButton, renderMarkdownInto, runFromButton, type MarkdownContext } from './dom';
import { QuestionChatView } from './question-chat-view';

/**
 * Per-question chat, addressed by question id since one {@link QuestionCard}
 * instance draws every question in the quiz.
 *
 * Message history lives on the host ({@link QuizView}), not here — see
 * {@link QuestionChatDeps} in `question-chat-view.ts` for why.
 */
export interface QuestionCardChatDeps {
  historyOf(questionId: string): readonly ChatMessage[];
  setHistory(questionId: string, history: readonly ChatMessage[]): void;
  /** Absent when the conversation is closed: an archived attempt is read-only. */
  readonly ask?: (question: Question, history: readonly ChatMessage[]) => Promise<string>;
}

/**
 * States the outcome in a small badge instead of washing the whole card in
 * red or green.
 *
 * A card-wide tint reads as an alarm and, with four questions on screen, turns
 * the note into a traffic light. One badge plus the dashed outlines on the
 * options themselves carry the same information at a fraction of the volume.
 */
function renderVerdict(
  parent: HTMLElement,
  handler: AnyQuestionType,
  question: Question,
  answer: unknown,
  grade: Grade,
): void {
  const badge = parent.createSpan({ cls: 'ngq-card-badge' });
  if (grade.correct) badge.setText(t('verdictCorrect'));
  else if (grade.score > 0) badge.setText(handler.partialLabel?.(question, answer) ?? formatPercent(grade.score));
  else badge.setText(t('verdictWrong'));
}

/**
 * Draws one question: its number, prompt, the type-specific body, and — once
 * checked — its outcome and explanation.
 *
 * Everything type-specific is delegated to the registered
 * {@link QuestionType}; this card contains no knowledge of what a question
 * looks like, which is what lets a new type slot in without touching the UI.
 */
export class QuestionCard {
  constructor(
    private readonly deps: {
      readonly markdown: MarkdownContext;
      readonly registry: QuestionTypeRegistry;
      readonly session: QuizSession;
      /** Called after an answer changes, so the host can refresh its progress. */
      readonly onAnswerChange: () => void;
      /**
       * Called when a single question is checked in `immediate` mode.
       *
       * Async because the check may have to mark the answer with the AI first.
       * A rejection leaves the question unrevealed, with the reason shown
       * under its Check button.
       */
      readonly onReveal: (question: Question) => Promise<void>;
      /** Absent when the host has no AI provider wired up (e.g. tests). */
      readonly chat?: QuestionCardChatDeps;
    },
  ) {}

  render(parent: HTMLElement, question: Question, position: number): void {
    const { registry, session } = this.deps;
    const handler = registry.require(question.type);
    const revealed = session.isRevealed(question);
    const grade = revealed ? session.gradeOf(question) : undefined;

    const card = parent.createDiv({ cls: 'ngq-card' });
    card.dataset.type = question.type;
    if (revealed) {
      card.addClass('is-revealed');
      card.addClass(grade?.correct ? 'is-correct' : grade && grade.score > 0 ? 'is-partial' : 'is-wrong');
    }

    const header = card.createDiv({ cls: 'ngq-card-header' });
    header.createSpan({ cls: 'ngq-card-number', text: String(position) });
    renderMarkdownInto(this.deps.markdown, question.text, header.createDiv({ cls: 'ngq-card-prompt' }));
    if (grade) renderVerdict(header, handler, question, session.answerOf(question), grade);

    // Everything below the header shares one left edge, set once here. The
    // number chip in the header is the only thing that sits outside it, which
    // is what makes the prompt, the answers, the explanation and the chat read
    // as one column instead of four elements each indented on their own terms.
    const content = card.createDiv({ cls: 'ngq-card-content' });

    const body = content.createDiv({ cls: 'ngq-card-body' });
    const actions =
      !revealed && session.quiz.checkMode === 'immediate'
        ? content.createDiv({ cls: 'ngq-card-actions' })
        : null;

    // The per-question Check button has to exist before the body is rendered so
    // that answer changes can enable it, but it has to sit *below* the body in
    // the DOM. Creating the container first and filling it afterwards satisfies
    // both without reaching back into the DOM to find the button later.
    let onLocalChange = () => {};
    handler.render(this.contextFor(question, body, revealed, () => onLocalChange()));

    if (actions) {
      const button = createButton(actions, t('check'));
      const error = content.createDiv({ cls: 'ngq-check-error' });
      button.addEventListener('click', () => {
        void runFromButton(button, t('checking'), error, () => this.deps.onReveal(question));
      });
      // Only re-enabled while the button is idle: a check in flight must not
      // be re-armed by the learner editing their answer underneath it.
      const sync = () => {
        if (!button.hasClass('is-busy')) button.disabled = !session.isAnswered(question);
      };
      onLocalChange = sync;
      sync();
    }

    if (revealed && question.explanation) {
      const note = content.createDiv({ cls: 'ngq-explanation' });
      note.createDiv({ cls: 'ngq-explanation-label', text: t('explanation') });
      renderMarkdownInto(this.deps.markdown, question.explanation, note.createDiv());
    }

    // The AI's note comes last of the three, and only once checked: the badge
    // says what happened, the explanation says why the answer is what it is,
    // and this says what *your* answer did — which is also what the chat
    // below it is for continuing.
    const verdict = revealed ? session.reviewOf(question) : undefined;
    if (verdict?.feedback) {
      const note = content.createDiv({ cls: 'ngq-feedback' });
      note.createDiv({ cls: 'ngq-feedback-label', text: t('aiFeedback') });
      renderMarkdownInto(this.deps.markdown, verdict.feedback, note.createDiv());
    }

    this.renderChat(content, question);
  }

  /**
   * The AI discussion, when there is one to hold or one to show.
   *
   * Nothing is drawn for an archived attempt whose question was never
   * discussed: with the panel now always open, a silent empty box under every
   * question of a ten-question archive is the one thing worse than a toggle.
   */
  private renderChat(parent: HTMLElement, question: Question): void {
    const chat = this.deps.chat;
    if (!chat) return;
    if (!chat.ask && chat.historyOf(question.id).length === 0) return;

    const ask = chat.ask;
    new QuestionChatView(parent.createDiv(), {
      markdown: this.deps.markdown,
      historyOf: () => chat.historyOf(question.id),
      setHistory: (history) => chat.setHistory(question.id, history),
      ...(ask ? { ask: (history: readonly ChatMessage[]) => ask(question, history) } : {}),
    }).render();
  }

  private contextFor(
    question: Question,
    body: HTMLElement,
    revealed: boolean,
    onLocalChange: () => void,
  ): RenderContext<Question, unknown> {
    const { session } = this.deps;
    return {
      question,
      answer: session.answerOf(question),
      el: body,
      revealed,
      grade: revealed ? session.gradeOf(question) : undefined,
      shuffleOptions: session.quiz.shuffleOptions,
      rng: session.rngFor(question),
      renderMarkdown: (source, target) => renderMarkdownInto(this.deps.markdown, source, target),
      setAnswer: (answer) => {
        session.setAnswer(question, answer);
        onLocalChange();
        this.deps.onAnswerChange();
      },
    };
  }
}
