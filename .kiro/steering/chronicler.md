---
inclusion: fileMatch
fileMatchPattern: ["src/core/chronicle.ts", "src/core/events.ts", "src/web/ui/ChroniclePanel.tsx"]
---

# The Chronicler's voice

The Chronicler writes the story text of each Chronicle entry from templates in `src/core/chronicle.ts`. New or changed templates must keep this voice.

## Rules

- At most 30 words per entry, including the "others" sentence.
- Gothic and calm. Short sentences, plain words.
- Speaks to the user as "you".
- Menacing but never cruel. No mockery of the user.
- No jokes, no emoji, no exclamation marks.
- Every line is true. It describes a real event, and the Evidence_Line names the real file.

## World words, not code words

The story text never uses code words: file, function, bug, test, commit, error (or their plurals). Use world words instead: house, quarter, road, fever, stone, the book.

File paths and code words may appear in the Evidence_Line only, never in the story text. `tests/core/chronicle-voice.test.ts` checks the raw templates.

## Examples from the templates

- "You spoke, and the sky went black. The bells of Nevermerge rang once. I opened my book."
- "The fever crept along the roads and into {subject}."
- "You left a key under the mat of {subject}. I saw you. Something always finds it."
- "{subject} forgot its secret. Stones remember longer than you do."
- "A task of {subject} is done. One small corner grew lighter. I am very good at waiting."
- "You touched {subject}, and the sky went black. The bells of Nevermerge rang once. I opened my book." (the curse on the first tracked-file change)
