# NextGen Quiz AI — example

Drop this note into a vault with the plugin enabled to see every question type.

## Graded at the end, with partial credit

```quiz
id: ts-basics
title: TypeScript basics
shuffle: true
questions:
  - type: single
    text: What is `never`?
    options: [A type with no possible values, A runtime value, An operator, A modifier]
    answer: 0
    explanation: "`never` is the empty type: no value is assignable to it."

  - type: multi
    text: "Which of these are primitive types? (several apply)"
    options: [string, object, symbol, Array, bigint]
    answer: [string, symbol, bigint]
    explanation: "`object` and `Array` are structural types, not primitives."

  - type: text
    text: Which keyword declares a structural contract that can be merged across files?
    answer: [interface]
    explanation: Declaration merging works for interfaces, not for type aliases.

  - type: match
    text: Match each utility type with what it does
    pairs:
      - [Partial<T>, every field becomes optional]
      - [Required<T>, every field becomes mandatory]
      - [Readonly<T>, every field becomes read-only]
      - ["Record<K, V>", builds an object type from keys and a value type]
    distractors: [removes a field from the type]
```

## Graded one question at a time

```quiz
id: numbers-and-patterns
title: Numbers and patterns
checkMode: immediate
questions:
  - type: text
    text: What is π to two decimal places?
    answer: ["3.14159"]
    tolerance: 0.01
    placeholder: "3.14"

  - type: text
    text: Write any valid six-digit hex colour.
    answer: ["a hex colour such as #1a2b3c"]
    pattern: "^#[0-9a-fA-F]{6}$"
```

## Marked and commented on by AI

Needs an OpenAI key in settings. Every answer comes back with a note from the
model, and the open task at the end has no answer key at all — only the
criteria it is marked against.

```quiz
id: passive-voice-drill
title: Passive voice
aiReview: true
questions:
  - type: single
    text: Which sentence is in the passive voice?
    options:
      - The fish was eaten by the cat.
      - The cat ate the fish.
      - The cat was hungry.
      - Eat the fish.
    answer: 0

  - type: written
    text: Rewrite in the passive voice — "The committee has rejected the proposal."
    criteria: Passive voice, present perfect kept, the committee may be dropped or kept with "by".
    sample: The proposal has been rejected by the committee.
    explanation: The passive of a present perfect is "has/have been" plus the past participle.

  - type: written
    text: 'Correct the mistakes: "The letters was wrote by she yesterday."'
    criteria: Plural agreement (were), past participle (written), object pronoun (her).
    sample: The letters were written by her yesterday.
```
