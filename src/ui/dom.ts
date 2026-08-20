import { App, Component, MarkdownRenderer, moment } from 'obsidian';

/**
 * The narrow slice of Obsidian a renderer needs in order to draw Markdown.
 * Passing this around instead of the whole plugin keeps the UI classes
 * constructible in isolation.
 */
export interface MarkdownContext {
  readonly app: App;
  /** Lifecycle owner; child components are unloaded with it. */
  readonly component: Component;
  /** Note the block came from, so wikilinks and embeds resolve correctly. */
  readonly sourcePath: string;
}

/**
 * Renders Markdown into `target`.
 *
 * Question text, options and match items all go through here rather than being
 * assigned as plain text: authors expect `code`, $LaTeX$ and [[wikilinks]] to
 * work inside a quiz, and it costs nothing to support them.
 */
export function renderMarkdownInto(ctx: MarkdownContext, source: string, target: HTMLElement): void {
  void MarkdownRenderer.render(ctx.app, source, target, ctx.sourcePath, ctx.component);
}

/** A labelled button with the plugin's own class, for consistent styling. */
export function createButton(
  parent: HTMLElement,
  text: string,
  options: { cta?: boolean; onClick?: () => void } = {},
): HTMLButtonElement {
  const button = parent.createEl('button', { cls: 'ngq-button', text });
  if (options.cta) button.addClass('mod-cta');
  if (options.onClick) button.addEventListener('click', options.onClick);
  return button;
}

/**
 * Runs an action that can fail and can take a while, from a button.
 *
 * Used for every check that goes through the AI: the button reports that it is
 * working, and a failure lands next to it as text with the button live again,
 * so retrying is one click and nothing about the attempt is lost. On success
 * nothing is restored — the caller re-renders, and the button goes with it.
 */
export async function runFromButton(
  button: HTMLButtonElement,
  busyLabel: string,
  errorEl: HTMLElement,
  action: () => Promise<void>,
): Promise<void> {
  const label = button.textContent ?? '';
  button.disabled = true;
  button.addClass('is-busy');
  button.setText(busyLabel);
  errorEl.empty();

  try {
    await action();
  } catch (error) {
    errorEl.setText(error instanceof Error ? error.message : String(error));
    button.disabled = false;
    button.removeClass('is-busy');
    button.setText(label);
  }
}

/** Locale-aware clock time, e.g. `14:32`. */
export function formatTime(timestamp: number): string {
  return moment(timestamp).format('LT');
}

/** Locale-aware date without the year, e.g. `19 Aug`. */
export function formatDay(timestamp: number): string {
  return moment(timestamp).format('D MMM');
}

/** `2026-08-19` — the grouping key for the review panel. */
export function dayKey(timestamp: number): string {
  return moment(timestamp).format('YYYY-MM-DD');
}

/** Locale-aware date and time from an ISO stamp, e.g. `19 August 2026 11:42`. */
export function formatDateTime(iso: string): string {
  return moment(iso).format('LLL');
}

/** Human-readable gap, e.g. `in 6 days`. */
export function fromNow(timestamp: number): string {
  return moment(timestamp).fromNow();
}
