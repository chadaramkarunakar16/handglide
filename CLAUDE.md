# HandGlide

Open-source alternative to OpenAI Skydive for Windows. A standalone project.

## Commands

- `npm test` unit tests, `npm run check` types, `npm start` run it, `npm run dist` installer in `release/`.
- Live tests are in `tests/live/`. They take over the mouse: say so before running one.
  `GEMINI_API_KEY=... node tests/live/features.mjs <workdir> [name,name]`

## Rules

- The user may have their own copy of the app open. Do not close it. Give a test copy a different shortcut.
- Only call a feature working when it passed live; record it in `docs/FEATURES.md`.
- At rest only the logo floats; the bar appears in use. No characters or cursor buddy.
- The API budget is the user's: use the cheapest model that passes, and the fewest live calls.
- Publishing the repo, a release or a post needs the user's yes each time.
