<img src="build/logo.svg" width="96" alt="HandGlide logo">

# HandGlide

Talk to your Windows computer, or type, and watch it happen. An open-source alternative to OpenAI Skydive that runs on your own API key: Google Gemini, OpenAI, Anthropic or OpenRouter.

HandGlide is not affiliated with OpenAI, Google, Anthropic or OpenRouter. See the one-page introduction: https://chadaramkarunakar16.github.io/handglide/

## Demo

[![HandGlide 0.2 demo: planning a route, memory, skills, Claude or ChatGPT plan, other AI apps](media/handglide-demo.jpg)](media/handglide-demo.mp4)

[Watch the demo (under two minutes)](media/handglide-demo.mp4).

> **Early version (0.2).** Watch it while it works.

## Memory, skills and other apps

- **It remembers you.** Corrections and preferences are kept on your computer. See or delete them under Settings, About you.
- **It learns skills.** Tray menu, Skills: name something, read the notes it writes from the web, save, and practise. Or use the [master prompt](docs/MASTER-PROMPT.md) from another app.
- **It works with your other AI apps.** Allow it in Settings, copy the setup into Claude Desktop, Claude Code, Antigravity or another MCP app, and they share HandGlide's memory and skills, and can act on screen under the same Allow and refuse rules.
- **It can use your Claude subscription.** Install [Claude Code](https://claude.com/claude-code), run `claude` and type `/login`, then choose Claude subscription in Settings. HandGlide starts your own Claude Code with only HandGlide's tools: no shell, no file access. For voice, press Ctrl+Space, speak and pause: it uses Windows voice typing, so no API key is needed. There is no separate "is it done" check or drawings.
- **Antigravity users:** type inside Antigravity and let it use HandGlide through the connection above.
- **It can use your ChatGPT plan.** Choose ChatGPT plan in Settings and press Continue with ChatGPT (Plus or Pro).

## Install

1. Download the installer from the [latest release](https://github.com/chadaramkarunakar16/handglide/releases/latest), or build it yourself (below).
2. It is not code-signed yet, so Windows may warn you: **More info > Run anyway**.
3. Choose a provider in Settings and paste its API key. Gemini keys are free to create at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).

## Providers and models

Each job gets an inexpensive model. You can name a different one in Settings.

| Provider | Does the task | Judges and suggests | Voice | Tried live |
|---|---|---|---|---|
| Gemini | typed: `gemini-3.5-flash-lite`; voice: `gemini-4-live` | `gemini-flash-lite-latest` | yes | yes |
| OpenAI | `gpt-6-luna` | `gpt-6-luna` | speech turned into text | **no, automated tests only** |
| Anthropic | `claude-haiku-5-5` | `claude-haiku-5-5` | no | **no, automated tests only** |
| OpenRouter | `google/gemini-3.5-flash-lite` | `openai/gpt-6-luna` | no | **no, automated tests only** |

## Browsers

- Web pages open in a **guest window** of Chrome, Edge, Firefox or Brave, with its own empty profile: signed in nowhere.
- Ask for your own ("check my email", "in my Chrome") and it uses your browser with your accounts. Settings can make that the default.
- It clicks and types on the screen as you would, and declines bulk messaging, following or collecting. **No tool can promise that a website will not restrict an account for automated use.** Read the site's rules before using it on an account you care about.

## Use

- At rest only the logo floats at the top of the screen. **Ctrl + Space** or a click opens the bar; pressing it again stops and shrinks it back.
- Type what you want and press Enter, or press **Mic** (Ctrl + D) and say it.
- Ask "where is...?" or "show me how" and it draws on your screen: circles, arrows, notes. Point at a drawing and press **X**, or ask it to clear them.
- Ask it to explain something and it builds a flowchart on the screen, one step at a time.
- **Hold Ctrl + Space** and talk, then let go.
- "Teach me..." or "walk me through..." circles one step at a time. It watches for your click, right-click or Enter and gives the next step on its own.
- When only you can do something (a password, a code, a choice), do it and it carries on. After you take the mouse, it carries on once the mouse rests for a few seconds.
- After an answer it offers two next steps to tap. Spoken requests get spoken answers. Both can be changed in Settings.
- The camera button, "play rock, paper, scissors" or "look at what I am holding" uses the front camera. It asks first, shows the picture while the camera is on, and turns it off afterwards.
- Say "do it" to have something done.
- After it has done something, a second look at the screen checks the result before you are told it is finished. If it is not, it tries once more, then says what is missing.
- **Stop** or **Esc twice** ends a task at once. Moving your mouse pauses it; press **Resume** to carry on.

## What it will not do

- Pay, sign in, or enter passwords, codes or card numbers.
- Send, delete, submit, change settings or type into a command window without your **Allow**.

These checks rely on what the model says it is touching and on a word list. They lower the risk; they do not remove it.

## Your data

- While you use it, pictures of your main screen (about one a second, plus one for the final check), your voice, and camera pictures when you ask it to look or play, go to the provider you chose. **On a free key Google may use them to improve its products.**
- While a window with a protected word in its title is open (password managers and banking by default), no picture is taken.
- Skills: learning one sends a web search and the notes to your AI provider. Notes come from web pages, so read them before saving.
- Other apps: off until you allow it in Settings. What a connected app reads or sees goes to that app's AI provider.
- Claude subscription: requests and screen pictures go to Anthropic through your own Claude Code. HandGlide never reads its sign-in.
- ChatGPT sign-in is stored encrypted; requests count against your plan. For voice it uses Windows voice typing, which sends your speech to Microsoft.
- Once a start, the installed app asks GitHub whether a newer release exists. Nothing about you is sent.
- Memory: what you tell it about yourself, your corrections and your recent requests are kept encrypted on your computer and sent to your AI provider with each request. See, edit, delete or switch it off in Settings under About you. Passwords, codes, keys and long numbers are filtered out, but the filter cannot catch everything.
- HandGlide stores no pictures or sound and sends no usage data. A short list of what it did (never the typed text) is kept on your computer: tray icon, Activity log. Your key is encrypted by Windows on your computer.

## Limits

- Windows only, main display only.
- While it waits for you in a lesson it keeps watching for your clicks; do the step or press Stop before opening something private.
- It cannot control programs running as administrator.
- Clicks are lined up with the controls Windows reports; where a program reports none (games, remote desktops), accuracy rests on the model alone.
- Small or crowded controls are sometimes missed.
- Longer tasks can fail or be left half done. The final check catches many of these, not all, so look at the result yourself.
- It does not start until you finish speaking. It remembers only what you tell it about yourself and your recent requests. See [docs/FEATURES.md](docs/FEATURES.md).

## Build from source

Needs Node 22 or newer.

```powershell
npm install
npm test
npm run dist      # installer in release/
npm start         # or just run it
```

`tests/live/e2e.mjs` drives the real app against a full-screen test window, and `tests/live/chrome.mjs` against a separate Chrome window. `tests/live/long.mjs` runs longer tasks and `tests/live/features.mjs` checks one feature at a time. All of them take over your mouse, and the app is locked to the test windows while they run.

## Licence

MIT
