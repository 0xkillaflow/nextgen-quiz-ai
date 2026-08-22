# NextGen Quiz AI

Interactive quizzes inside Obsidian notes, with spaced repetition and
AI-assisted question generation.

A fenced `quiz` block turns into a working quiz in reading and live-preview
mode. Answers are graded locally, results are scheduled for review, and nothing
is ever written back into your notes.

## Installation

This plugin isn't on the community plugin store. Install it one of two ways:

**BRAT** — in the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin,
"Add beta plugin", and give it this repository. `main.js`, `manifest.json` and
`styles.css` are committed at the repository root, so BRAT can install and
update straight from the default branch without a GitHub release.

**Manual** — copy `main.js`, `manifest.json` and `styles.css` into
`<vault>/.obsidian/plugins/nextgen-quiz-ai/` and enable the plugin from
Obsidian's settings.

## Authoring

````markdown
```quiz
id: ts-basics
title: TypeScript basics
shuffle: true
questions:
  - type: single
    text: What is `never`?
    options: [A type, A value, An operator, A modifier]
    answer: 0
    explanation: A type with no possible values.

  - type: multi
    text: Which of these are primitive types?
    options: [string, object, symbol, Array]
    answer: [0, 2]

  - type: text
    text: Which keyword declares an interface?
    answer: [interface]

  - type: match
    text: Match each utility type with what it does
    pairs:
      - [Partial<T>, every field becomes optional]
      - [Readonly<T>, every field becomes read-only]
    distractors: [removes a field from the type]
```
````

Every block needs an `id:` and a `title:`. The id is the quiz's identity —
its review schedule, its attempt journal and its record in `data.json` all hang
off that one string — so it is written down rather than derived from the block's
text: a quiz you edit is still the same quiz, and should keep its history.

Question text, options and match items are rendered as Markdown, so `code`,
$LaTeX$ and `[[wikilinks]]` all work.

### Quiz-level fields

| Field | Default | Meaning |
|---|---|---|
| `id` | **required** | Identity used for scheduling, history and journals |
| `title` | **required** | Heading shown above the questions, and the journal's name |
| `checkMode` | setting | `end` grades everything at once, `immediate` grades each question as it is answered |
| `partialCredit` | setting | Fractional scores for multi-answer and matching questions |
| `aiReview` | `false` | Have the model mark and comment on every answer |
| `shuffle` | setting | Shorthand for both flags below |
| `shuffleQuestions` / `shuffleOptions` | setting | Fine-grained shuffling |
| `points` | `1` | Default weight for questions in this block |

### Question fields

Every type accepts `text`, `explanation`, `points` and `id`.

| Type | Required | Optional |
|---|---|---|
| `single` | `options`, `answer` | — |
| `multi` | `options`, `answer` (list) | — |
| `text` | `answer` (string or list) | `ignoreCase` (default `true`), `pattern`, `tolerance`, `placeholder` |
| `match` | `pairs` | `distractors` |
| `written` | `criteria` | `sample`, `placeholder` |

`answer` accepts either a zero-based option index or the option's literal text,
so reordering options does not silently break the key.

Inline YAML lists split on commas, so any item that *contains* a comma must be
quoted — in `options`, `answer` and `pairs` alike:

```yaml
options: ["Record<K, V>", Partial<T>]   # without the quotes this is 3 options
```

`pairs` accepts any of three spellings:

```yaml
pairs:                    pairs:                       pairs:
  Partial<T>: optional      - [Partial<T>, optional]     - left: Partial<T>
  Readonly<T>: read-only    - [Readonly<T>, read-only]     right: optional
```

## Grading

- **single** — right or wrong.
- **multi** — `(hits − wrong picks) / correct options`, floored at zero, so
  ticking every box is worth nothing.
- **text** — regular expression if `pattern` is set, else numeric comparison if
  `tolerance` is set, else normalised string equality (trimmed, internal
  whitespace collapsed, case-insensitive unless `ignoreCase: false`).
- **match** — the fraction of pairs linked correctly. A partly-correct answer
  is reported as `3/4`, the number of pairs, rather than as a percentage.
- **written** — marked by the model against `criteria`; see below.

With `partialCredit: false` every type becomes all-or-nothing. The quiz score
is the points-weighted average.

## AI marking

`aiReview: true` sends every answer to the model when the quiz is checked. It
comes back with a short comment on each one, shown under the question — including
on the questions the quiz graded itself, where the marking is not up for debate
and the comment says *why* the answer was right or wrong.

It also unlocks the `written` type: an open task with no answer key, which the
model marks against the criteria the block states.

```yaml
- type: written
  text: Rewrite this in the passive voice — "The cat ate the fish."
  criteria: Passive voice, same tense, meaning unchanged.
  sample: The fish was eaten by the cat.
```

A block containing one switches `aiReview` on whether or not it says so: there
is no other way to grade it. Everything else works offline as before.

Checking is one request per attempt, on the chat model, and it is the only
thing standing between the learner and their score — so when it fails, the
error is shown next to the Check button and nothing is revealed. Press it again
and the same answers are re-marked; a dropped connection never costs an
attempt. The verdicts are archived with the attempt, so an open answer keeps
its score when you reopen the journal months later.

## Matching

Tap an item on either side, then tap its counterpart on the other; the pair
lights up in a shared colour. Tap a linked item to break the link. This works
identically with a mouse, a touchscreen and the keyboard, which is why there is
no drag and drop.

## Spaced repetition

Every finished attempt is scored and scheduled with an SM-2 variant. A pass
moves the quiz out 1 day, then 6 days, then by its easiness factor; a fail
(below 60%) brings it back in ten minutes, so the correction lands while it is
still fresh.

The **Quiz reviews** panel lists what is due now and what is coming, grouped by
day, with the exact time each quiz returns. Click a row to open its note.

Attempt history lives in the plugin's `data.json`, never in your notes.
Turn it off entirely with *Track attempts* in settings.

## Attempt history

Every finished attempt is archived as an ordinary note in `data/nextgen-quiz-ai/`, one
per quiz. Opening it shows the quiz exactly as it was that day, with your
answers filled in and locked — the same screen you see right after checking,
minus the buttons.

````markdown
---
ngq-id: ts-basics
ngq-source: "[[Notes/TS]]"
attempts: 10
last-score: 0.75
last-attempt: 2026-08-19T11:42
---

| Date | Score | Correct |
| --- | --- | --- |
| 2026-08-19 11:42 | 75% | 3/4 |

```quiz-history
versions:
  - hash: 1a2b3c
    since: 2026-08-12T09:00
    source: |-
      id: ts-basics
      title: TypeScript basics
      questions:
        - type: single
          …
attempts:
  - at: 2026-08-19T11:42
    version: 1a2b3c
    score: 0.75
    given: { q1: 0, q2: [0, 2] }
    reviews:
      q3: { score: 0.5, feedback: "The tense changed — 'was eaten', not 'is eaten'." }
```
````

Attempts are keyed by the quiz's `id`. The questions are stored **once per
revision**, not once per attempt. A
thirty-question quiz answered ten times costs about 13 KB and renders thirty
question cards; a self-contained snapshot per attempt would cost 82 KB and
render three hundred. When you edit the quiz, the fingerprint of its questions
changes and a new revision is appended, so older attempts keep showing the
questions they were actually answered against.

The fingerprint is computed over the *parsed* questions, so reindenting a block,
reordering its keys or adding a comment does not create a revision.

Everything outside the generated regions — the frontmatter keys, the summary
table and the `quiz-history` block — is left alone, so notes you add to a
journal survive.

The table carries no markers of its own: it is found by its header row and
rewritten in place, because an HTML comment around it would show up as raw
markup in Live Preview and stop the table under it from rendering. Delete the
table and it stays deleted — the block below is the record, and the table is
there to be read.

Journals are an archive, not the source of truth: scheduling lives in the
plugin's `data.json`, and deleting a journal costs you the record and nothing
else. Turn them off, move the folder or change how many attempts to keep in
settings.

A `readonly: true` block with a `given:` map works anywhere, not just in a
journal — it is the ordinary quiz renderer in a locked state:

```yaml
readonly: true
given:
  q1: 0
  q2: [0, 2]
questions: …
```

## AI generation

Bring your own OpenAI key (Settings → NextGen Quiz AI → AI generation). Two
commands are available:

- **Generate quiz from the current note**
- **Generate quiz from the selection**

Pick the title, the question count, the allowed types, a difficulty and an
output language; long notes are split at heading boundaries and the quota is
spread across the sections. Everything the model returns is validated through
the same parser the notes use, then shown for review — you choose what actually
gets inserted. The block is written with an `id` derived from the title.

Two levels of prompt are yours to change:

- **Extra instructions**, in the dialog — "focus on the exceptions", "quote the
  original terms". They are about the note in front of you, so they are asked
  for per generation and offered again next time.
- **Generator instructions**, in settings — the standing rules every request
  starts with. Leave them empty to use the built-in ones; the list of available
  question types is always appended, so it cannot go stale.

Switching **Check answers with AI** on in the dialog writes `aiReview: true`
into the block and lets the generator write open `written` tasks.

Your API key is stored unencrypted in the plugin's `data.json`, which is the
only option Obsidian offers plugins. If your vault syncs or is shared, use a
key scoped to this purpose and revoke it if the vault ever leaves your control.

Any OpenAI-compatible gateway works via the **API base URL** setting. The model
must support structured outputs.

## Architecture

```
src/
  core/        domain: model, registry, grading contracts, scoring, rng
  questions/   one file per question type — the only place types are defined
  parser/      YAML → Quiz, and data → YAML
  state/       in-memory attempt session; persisted schedule and attempt index
  srs/         scheduling
  history/     question fingerprints, journal document model, journal files
  ui/          code block renderers, review panel, modals
  ai/          provider, schema, chunking, generation, marking
  settings/    settings model and tab
```

`core/` imports nothing from `obsidian`, which is what keeps parsing, grading
and scheduling testable in plain Node.

Adding a question type is one file plus one line:

```ts
// src/questions/ordering.ts
export const orderingType: QuestionType<OrderingQuestion, OrderingAnswer> = {
  type: 'ordering',
  label: 'Ordering',
  parse(raw, ctx) { /* … */ },
  emptyAnswer(question) { /* … */ },
  parseAnswer(raw, question) { /* … */ },
  isAnswered(question, answer) { /* … */ },
  render(ctx) { /* … */ },
  grade(question, answer, { partialCredit, review }) { /* … */ },
  aiSchema() { /* … */ },
  aiHint() { /* … */ },
};

// src/questions/index.ts
registry.register(orderingType);
```

The parser, renderer, settings UI and AI schema all read the registry, so none
of them need changing.

## Development

```bash
npm install
npm run dev        # watch build
npm test           # vitest
npm run build      # typecheck + production bundle
```

`main.js` and `styles.css` are committed so BRAT can install directly from the
branch — run `npm run build` and commit the result before pushing a change
users should pick up.

## License

MIT
