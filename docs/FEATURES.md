# Skydive features against HandGlide

Collected 16 December 2026 from OpenAI's [announcement](https://openai.com/index/meet-skydive/), [help article](https://help.openai.com/en/articles/20001745-using-skydive-on-your-mac) and [docs](https://learn.chatgpt.com/docs/features/skydive), and from a [round-up of posts](https://latent.space/p/ainews-template-substack-style-6ccd999f58f86e89/), search results for Reddit and YouTube. Social claims are what posters say, not something verified here.

**Built** = the code exists. **Tested** = run live on this laptop. Only "Passed" belongs in a video.

| # | Skydive does | HandGlide: built | Tested |
|---|---|---|---|
| 1 | Typed requests | yes | Passed |
| 2 | Spoken requests | yes | Passed once, with a recorded voice |
| 3 | Starts acting while you are still talking | no (waits for you to finish) | |
| 4 | Switch between voice and typing (Ctrl+D) | yes | Passed (fake microphone) |
| 5 | Mute the microphone | yes | Passed (same switch) |
| 6 | Watches the screen live, also while acting | part (about one picture a second) | |
| 7 | Click, type, scroll, drag, keyboard shortcuts | yes | Passed |
| 8 | Opens apps and websites | yes | websites passed; opening Calculator passed |
| 9 | Works across two apps | yes | Partly: web page to Paint typed the details, left unfinished |
| 10 | "Where is...?": shows you without doing it | yes (circles the control) | Passed |
| 11 | Text replies on the screen; change their colour | yes | Passed |
| 12 | Draws circles, arrows and notes; clear by asking or an X | yes | circle, X and clearing passed; a labelled arrow drew once, not scored as a pass |
| 13 | Change direction mid-task | part (a follow-up is sent to the running task) | Passed once, typed |
| 14 | Moving the mouse or typing pauses it, then it carries on | part (mouse only, noticed before each action, press Resume) | Passed (mouse) |
| 15 | Stop button, Esc twice, the shortcut | yes | Stop and Esc twice passed; shortcut during a task passed |
| 16 | Asks before sending or deleting | yes | Passed |
| 17 | Keeps no screen or audio | yes (only a text log of actions) | |
| 18 | Bar at top centre, drag to corners, minimise | yes (rests as a floating logo) | Passed |
| 19 | Custom instructions | yes | Passed |
| 20 | Action speed: deliberate, balanced, fast | yes | not yet |
| 21 | Model speed: default or fastest | part (you can change the model name) | |
| 22 | Memory, with reset | yes | Facts you state and recent requests; edit, delete or switch off in Settings |
| 23 | Usage notices and pause at a limit | no | |
| 24 | Hands long tasks to ChatGPT or Codex | part | Other AI apps connect over MCP and use HandGlide; ChatGPT plan sign-in |

## Added beyond that list

Ideas taken from [HeyClicky](https://www.heyclicky.com/), built in our own way. Skydive's pages do not describe the first three.

| Feature | Tested |
|---|---|
| Teaches: circles one step, watches for your click or right-click, shows the next without being asked | Passed once on a test page (right-click, menu, button); later runs had stray clicks; not yet tried on the real Windows desktop. **After the move to the cheaper model: starts in the right place (3 of 3, off-screen), full walk-through not re-run** |
| Carries on after a step only you can do (password, code) | Not tested live |
| Carries on by itself after you take the mouse | Unit test only |
| Two next steps to tap after an answer | Passed |
| Hold the shortcut to talk | Passed (keys only; not with a real voice) |
| Spoken answers to spoken requests | Passed with sound muted; not heard aloud |

## Tasks people are showing

| Shown with Skydive | Nearest we can try here | Tested |
|---|---|---|
| Fill in forms | local sign-up form | Passed |
| Research in the browser | Wikipedia search and scroll, then say a fact | Flaky: failed, then passed after a fix (85 s) |
| Maps | find a landmark on OpenStreetMap | Passed on the last run (26 s), live model |
| Poster or slide from a web page | Paint | Partly: large text, but the headline ran off the canvas |
| Flowchart in Excalidraw | Excalidraw in Chrome | Passed |
| Tracker in Google Sheets | needs a signed-in account | not yet |
| Several browser tabs at once | open three sites | Passed |
| Explains a concept with a diagram | flowchart drawn on the screen, step by step | Passed |
| Watches you through the camera | "look at me", rock-paper-scissors | Camera opens and closes (fake camera). **Not tried with a real hand** |
| YouTube: a channel's subscribers | OpenAI channel | Passed |
| YouTube: live chat | Lofi Girl stream, read only (signed out) | Passed |
| YouTube: a popular video's views and likes | OpenAI channel | Passed on the last run (44 s), live model |
| Video editing by voice (Premiere, DaVinci) | app not set up here | |
| Photoshop thumbnail, Blender model, piano, games, aim trainer | not attempted; these need the speed and drawing control of a model built for it | |

- Skills: looked up on the web, approved by you, practised and scored.
- MCP server for other AI apps: memory, skills, screen and actions.
- ChatGPT plan sign-in (not yet tried with a real account).
- Claude subscription through the user's own Claude Code (not yet tried signed in).
- Update notice; first-run steps in Settings.

## Later

- Run the full lesson and the longer tasks again on the cheaper typed model.
- Live-test OpenAI, Anthropic and OpenRouter with real keys.
- Start acting while the user is still talking; usage notices.
- Camera game with a real hand; the installer on a clean PC.
