# Open-source Skydive alternative: product plan (16 December 2026)

**Name: HandGlide** (chosen 16 December).

**Decided:** English, worldwide, bring your own key, feature-for-feature close to Skydive, new name, marketed as "the open-source alternative to OpenAI Skydive".

## Name suggestions

Checked on 16 December: npm package and .com / .dev domain registration. **No trademark search was done.**

| Name | Why | npm | .dev | .com |
|---|---|---|---|---|
| **HandGlide** (suggested) | flying, like Skydive, with "hands" for what it does | free | free | taken |
| SwoopHand | a swoop is a fast dive; hands do the work | free | free | free |
| DoAlong | it does the task along with you, or shows you how | free | free | taken |
| VoxHand | voice plus hand; says exactly what it is | free | free | taken |
| TalkHand | the plainest: talk, it moves | free | free | taken |

VoxHand is also a Unity plugin with about 100 stars. The others only matched tiny unrelated repos (SwoopHand was not searched on GitHub).

## What Skydive is (from OpenAI's own pages)

Sources: [announcement](https://openai.com/index/meet-skydive/), [help article](https://help.openai.com/en/articles/20001745-using-skydive-on-your-mac), [docs](https://learn.chatgpt.com/docs/features/skydive), [VentureBeat](https://venturebeat.com/orchestration/openai-unveils-skydive-a-persistent-audio-visual-agent-that-controls-your-entire-computer-by-voice-in-near-realtime).

Mac only (macOS 26+), Pro or Business Premium. OpenAI says **Windows is coming "soon"**, so the Windows gap is temporary. It streams live screen video and audio to GPT-6.1 Terra; OpenAI reports actions 17x faster than its older computer use.

## Feature parity list

| Skydive does | Our version | Release |
|---|---|---|
| Small bar at top centre, drag to corners, minimise | same behaviour, our own design | 0.1 |
| Global shortcut (Ctrl+Space), tray or dock icon | same | 0.1 |
| Type or speak, switch mid-session, mute | same | 0.1 |
| Click, type, scroll, drag, shortcuts, open apps | same | 0.1 |
| Stop button, Esc twice, shortcut | same | 0.1 |
| Asks before sending or deleting | same, plus never pays or enters passwords | 0.1 |
| Text replies on the screen, colours on request | same | 0.1 |
| Action speed: deliberate, balanced, fast | same | 0.1 |
| Custom instructions | same | 0.1 |
| Live voice session: starts while you are still talking | Gemini Live with your key | 0.2 |
| Watches the screen continuously, also while acting | streamed frames | 0.2 |
| Change direction mid-task by talking | same | 0.2 |
| Your mouse or typing pauses it, then it resumes | same | 0.2 |
| Circles, arrows and notes; "show me where" | same; clear by asking or an X | 0.2 |
| Tells whether you are talking to it | the model decides; push-to-talk as fallback | 0.2 |
| Memory, with reset | local file | 0.3 |
| Usage notices and pause at a limit | cost meter and a daily cap on your key | 0.3 |
| Model speed: default or fastest | pick your model; OpenAI Realtime as second provider | 0.3 |
| Hands long tasks to ChatGPT or Codex | MCP, so other agents can use it | 0.3 |
| Keeps no screen or audio | same; nothing stored, no telemetry | 0.1 |

## How it is built

- **Electron + TypeScript.** It gives the floating bar, see-through overlay, global shortcut, microphone, screen stream and installer in one, and can go to Mac later. It uses more memory than a small native helper; measure it early.
- Windows input stays in a small PowerShell helper.
- **Bring your own key:** pasted once, encrypted with Windows' own storage, sent only to that provider.
- New repo, fresh history, MIT licence, key scan before the first push.

## What we may and may not copy

This is not legal advice.

- **Fine:** the idea, the features, the way it behaves. Saying "open-source alternative to OpenAI Skydive" to describe it.
- **Not fine:** their name in ours, logo, icon, artwork, sounds, videos, text, or any code taken from their app. We work from public pages only and do not take the ChatGPT app apart.
- The README says "not affiliated with OpenAI".

## Competition (stars on 16 December)

[freefall](https://github.com/walidboulanouar/freefall) 9.5k: live mode, guide mode, any model; Mac first, Windows in preview, installer unsigned. [opensky](https://github.com/saadkamal/opensky) 1.2k: Windows, signed installer, Gemini Live, many languages. **A close copy alone will not stand out.** What can: Windows done properly, a one-minute setup with a free key, and an honest public speed and success benchmark recorded on a weak laptop.

## Order of work

| When | Release | Done when |
|---|---|---|
| Days 1-2 | Spike: Gemini Live on your key, screen plus voice plus one click. Measure delay and free-tier limits. | Numbers written down. **If it cannot act within about 2 s, we rethink before building.** |
| Days 3-7 | 0.1: everything marked 0.1, installer | A second Windows PC installs it and runs a task |
| Week 2 | 0.2: live mode, steering, annotations; publish | 20 scripted tasks, results in the README |
| Week 3+ | 0.3 and what users ask for | |

Post from day 1: the news is hot now.

## Not promised

- Matching Skydive's speed or accuracy. They run a model and serving stack we do not have.
- Mac or Linux at launch: we cannot test them here.
- Free-tier limits and live-mode delay are unmeasured.
- Nothing is published or posted without your yes.
