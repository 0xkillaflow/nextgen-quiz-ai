import type { ChatMessage } from '../ai/llm-provider';
import { t } from '../i18n/strings';
import { renderMarkdownInto, type MarkdownContext } from './dom';

/**
 * What one question's chat panel needs. The message list is owned by the host
 * (see {@link QuizView}'s `chatHistories`) so it survives the full re-render
 * that revealing a *different* question triggers — this view itself is
 * recreated every render, so nothing it holds directly would live past that.
 */
export interface QuestionChatDeps {
  readonly markdown: MarkdownContext;
  historyOf(): readonly ChatMessage[];
  setHistory(history: readonly ChatMessage[]): void;
  /**
   * Sends the given (already-appended) history and resolves to the reply text.
   *
   * Absent for an archived attempt: the conversation is shown as it happened,
   * but a record is not a place to keep talking.
   */
  readonly ask?: (history: readonly ChatMessage[]) => Promise<string>;
}

/**
 * The conversation about one question: the turns so far, then a single input.
 *
 * There is no toggle and no send button. A question the learner wants to ask
 * about is a question they are already looking at, so the cost of a click to
 * open the panel bought nothing; and with one field on screen, Enter is
 * unambiguous. What is left is the shortest path from "I don't get this" to
 * having asked.
 *
 * Sending a message re-renders only this component's own subtree, not the
 * whole quiz block — the render contract elsewhere in this plugin reserves
 * full re-renders for phase changes (reveal, retry), and a chat reply
 * arriving is neither; redrawing the whole card list on every message would
 * also lose the scroll position of every other open chat panel.
 */
export class QuestionChatView {
  private pending = false;
  private error: string | null = null;
  /** Set while a turn is in flight, so the caret comes back where it was. */
  private refocus = false;

  constructor(private readonly root: HTMLElement, private readonly deps: QuestionChatDeps) {}

  render(): void {
    this.root.empty();
    this.root.addClass('ngq-chat');

    const history = this.deps.historyOf();
    if (history.length > 0) {
      const log = this.root.createDiv({ cls: 'ngq-chat-log' });
      for (const message of history) {
        const bubble = log.createDiv({ cls: 'ngq-chat-message' });
        bubble.addClass(message.role === 'user' ? 'is-user' : 'is-assistant');
        renderMarkdownInto(this.deps.markdown, message.content, bubble);
      }
    }

    if (this.pending) this.root.createDiv({ cls: 'ngq-chat-status', text: t('chatThinking') });
    if (this.error) this.root.createDiv({ cls: 'ngq-chat-error', text: this.error });

    if (this.deps.ask) this.renderForm();
  }

  private renderForm(): void {
    const form = this.root.createDiv({ cls: 'ngq-chat-form' });
    const textarea = form.createEl('textarea', {
      cls: 'ngq-chat-input',
      attr: { placeholder: t('chatPlaceholder'), rows: '1' },
    });
    textarea.disabled = this.pending;

    // The hint appears only once there is something to send: a permanent line
    // of instructions under every question is exactly the clutter removing the
    // button was meant to avoid.
    form.createDiv({ cls: 'ngq-chat-hint', text: t('chatEnterHint') });

    const sync = () => {
      form.toggleClass('has-text', textarea.value.trim() !== '');
      // Grow with the text rather than scroll inside a fixed box. The height
      // has to be measured, so it is the one thing here the stylesheet cannot
      // own; the minimum and the cap still live there. A detached element
      // measures zero, in which case the CSS minimum stands on its own.
      textarea.style.height = 'auto';
      if (textarea.scrollHeight > 0) textarea.style.height = `${textarea.scrollHeight}px`;
    };
    textarea.addEventListener('input', sync);
    sync();

    textarea.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        void this.send(textarea.value);
      }
    });

    if (this.refocus) {
      this.refocus = false;
      textarea.focus();
    }
  }

  private async send(raw: string): Promise<void> {
    const ask = this.deps.ask;
    const content = raw.trim();
    if (!ask || !content || this.pending) return;

    const history = [...this.deps.historyOf(), { role: 'user', content } as const];
    this.deps.setHistory(history);
    this.pending = true;
    this.error = null;
    this.render();

    try {
      const reply = await ask(history);
      this.deps.setHistory([...history, { role: 'assistant', content: reply } as const]);
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      this.pending = false;
      this.refocus = true;
      this.render();
    }
  }
}
