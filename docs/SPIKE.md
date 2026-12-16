# Spike results (16 December 2026)

**Verdict: go.** The plan's limit was "acts within about 2 s". Measured: about 1.1 s from the last spoken word to the click instruction.

| Test | Model | Clicked the right button | Middle time | Slowest |
|---|---|---|---|---|
| Spoken command, frames first | gemini-4-live | 6 of 6 | 1.1 s | 1.1 s |
| Typed command, 3 frames first | gemini-4-live | 5 of 6 | 0.6 s | 0.8 s |
| Typed command, 3 frames first | gemini-3.8-live | 4 of 6 | 0.7 s | 1.0 s |
| Typed command, 1 frame, 0.3 s before | gemini-4-live | first run 1 of 6, second 4 of 6 | 0.3-0.5 s | 0.7 s |

One end-to-end run: spoken command, model answer, real mouse click in a test window. The right button received it.

**Learned**

- A single frame sent just before the command is not reliably seen; misses often pointed at the centre or a corner. The app must stream frames all the time, so one is already there.
- Opening a session took 0.5-2.2 s. Keep it open; do not open one per command.
- The server closes a session after 120 s without input.

**Not measured**

- Real apps: the screens were clean fake ones with well-spaced buttons. Small icons and dense toolbars will be harder.
- A real voice, a real microphone, background noise: the speech was computer-generated.
- Free-tier limits: about 32 short sessions ran without a limit error; where the limit is, is unknown.
- Tasks with more than one step, and typing.

**Run it again** (`spike` folder, Git Bash): `powershell -File make-assets.ps1`, then `GEMINI_API_KEY=... node live.mjs voice`, or `node real-click.mjs`.

The runs used synthetic images and our own test window only; the real screen was never sent.
