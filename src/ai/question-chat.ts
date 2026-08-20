import type { Question, Quiz } from '../core/model';
import { toYaml } from '../parser/serialize-quiz';

/**
 * The system prompt for a question's "discuss with AI" chat.
 *
 * The question is serialised back to its own YAML — including the correct
 * answer — so the model can explain reasoning even before the learner has
 * revealed it themselves; the learner only ever sees what they typed and what
 * comes back, never this prompt.
 */
export function buildChatSystemPrompt(quiz: Quiz, question: Question, outputLanguage: string): string {
  return [
    'You are helping a learner understand one quiz question. Below is the ' +
      'question in YAML, including its correct answer. Use it to explain ' +
      'reasoning and answer follow-ups, but do not just recite the raw YAML ' +
      'back at the learner.',
    'Be concise and focus on reasoning rather than restating the question.',
    outputLanguage ? `Reply in ${outputLanguage}.` : 'Reply in the same language the learner writes in.',
    quiz.title ? `Quiz: ${quiz.title}` : '',
    '--- QUESTION ---',
    toYaml(question),
    '--- END QUESTION ---',
  ]
    .filter((line) => line !== '')
    .join('\n');
}
