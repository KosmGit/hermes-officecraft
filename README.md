<div align="center">

<img src="docs/images/banner.png" alt="Officecraft: the pixel-art office and kanban control room for Hermes Agent. An isometric office where agents work at the desks of their projects or rest in the common room." width="100%">

<br>

[![CI](https://github.com/KosmGit/hermes-officecraft/actions/workflows/ci.yml/badge.svg)](https://github.com/KosmGit/hermes-officecraft/actions/workflows/ci.yml) [![Version 0.2.0](https://img.shields.io/badge/version-0.2.0-f59e0b)](CHANGELOG.md) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) ![Hermes Agent ≥ 0.23](https://img.shields.io/badge/Hermes%20Agent-%E2%89%A5%200.23-7c3aed) ![Languages: EN · FR · ES](https://img.shields.io/badge/languages-EN%20%C2%B7%20FR%20%C2%B7%20ES-0ea5e9)

**[Quick start](#quick-start)** · **[Tour](#a-tour-of-the-office)** · **[States](#the-states-you-will-see)** · **[How it works](#how-it-works)** · **[Privacy](#privacy-and-safety)** · **[Development](#development)**

</div>

<br>

Officecraft draws your [Hermes Agent](https://github.com/NousResearch/hermes-agent) profiles as people in an isometric office, one island per kanban board. At a glance you see who is working, who went silent, who is queued behind a colleague, which cards are blocked and waiting for you, and whether the gateway, messaging and scheduled jobs are healthy. Then you act on it from the same page.

> [!NOTE]
> **Nothing is simulated.** Every desk, state and counter is read from your Hermes backend. An empty office is preferred to a fake one.

<p align="center">
  <img src="docs/images/scene-day.webp" alt="The Officecraft page: an isometric pixel-art office with agents at the desks of their projects and others resting in the common room, the projects in the bar below, and a side panel listing the cards that wait for a decision with the reason each bot gave." width="100%">
</p>

<table>
  <tr>
    <td align="center" width="25%"><b>🧭 Decide</b><br><sub>Blocked cards and approvals in one inbox</sub></td>
    <td align="center" width="25%"><b>🔗 Follow the chain</b><br><sub>Who waits for whom, up to the head</sub></td>
    <td align="center" width="25%"><b>🚀 Plan and recruit</b><br><sub>Campaigns of cards, new bots</sub></td>
    <td align="center" width="25%"><b>🏆 Play on real facts</b><br><sub>35 trophies from your own history</sub></td>
  </tr>
</table>

## Quick start

Requires Hermes Agent **0.23.0 or later, before 0.27.0**.

```bash
hermes plugins install https://github.com/KosmGit/hermes-officecraft --enable
hermes gateway restart
```

1. In the app, open **Capabilities → Plugins** and switch on the desktop half of Officecraft (desktop plugins ship off by default).
2. Open **Officecraft** in the sidebar.

<details>
<summary><b>Other ways to install, update or run it</b></summary>
<br>

| | |
|---|---|
| **From the app** | *Capabilities → Plugins → Install from Git*, paste the repository URL, then restart the gateway. |
| **In a browser** | Set `webapp.enabled: true` in your Hermes `config.yaml`, restart the gateway and run `hermes webapp`. |
| **Update** | `hermes plugins update hermes-officecraft`, then restart the gateway. |
| **Read-only mode** | Without the agent half (a remote backend where it is not installed, an older Hermes) the office still shows every agent with its state, and says what is missing. |

</details>

## A tour of the office

<table>
  <tr>
    <td width="44%" align="center"><img src="docs/images/decisions.webp" alt="The Decisions tab: cards grouped by project, each with the reason it is blocked, how many bots it holds back, and its Unblock and Comment buttons." width="320"></td>
    <td valign="middle">
      <h3>🧭 Decide from the office</h3>
      Blocked cards and approval requests land in one inbox, grouped by project, each with the reason its bot gave. A card that holds other bots back says how many.
      <br><br>
      Unblock, comment or answer without leaving the page.
    </td>
  </tr>
  <tr>
    <td valign="middle">
      <h3>🔗 See who waits for whom</h3>
      A bot whose card waits for a colleague's work is <b>queued</b>, not idle. Select it: the office follows the chain up to the card at its head, and tells you when that card is the one waiting for you.
    </td>
    <td width="56%"><img src="docs/images/scene-queue.webp" alt="A queued agent selected: its sheet says which colleague it waits for and who is at the head of the queue, and the scene outlines the agents upstream."></td>
  </tr>
  <tr>
    <td width="44%" align="center"><img src="docs/images/common-room.gif" alt="A short loop of the common room: resting agents play, read and drink coffee while others work at the desks of their projects."></td>
    <td valign="middle">
      <h3>🛋️ A common room that lives</h3>
      The desks never move. An agent at work sits on the island of its project; an agent that rests or waits in line goes to the common room, and its desk stays reserved until it is back.
      <br><br>
      There it plays, reads, eats or naps, and about every two minutes walks to another corner. Two windows show the same room at the same instant.
    </td>
  </tr>
  <tr>
    <td valign="middle">
      <h3>🚀 Plan a campaign</h3>
      Compose a graph of cards from a template or by hand, give each card its bot, preview the graph and create it in one write.
      <br><br>
      A guard card holds everything until you press <b>Launch</b>.
    </td>
    <td><img src="docs/images/campaign.webp" alt="The Campaign editor: an objective, cards with a bot each, and the previewed graph under its guard."></td>
  </tr>
  <tr>
    <td><img src="docs/images/recruit.webp" alt="The Recruit window: identity with a live character preview and the bot types, then the model and provider list."></td>
    <td valign="middle">
      <h3>🧑‍💼 Recruit a bot</h3>
      Name it, say what it takes and what it delivers, pick one of 22 bot types and a model. The character is drawn as you type, and joins the common room once Hermes has created the profile.
    </td>
  </tr>
  <tr>
    <td valign="middle">
      <h3>🌙 Night shift</h3>
      The office follows the clock and your theme. Select an agent to read its sheet: the card that waits for you, its running cards, its model and skills.
    </td>
    <td><img src="docs/images/scene-night.webp" alt="The office at night with an agent selected: the Team tab lists the card that waits for you, its running cards, model and skills."></td>
  </tr>
  <tr>
    <td><img src="docs/images/trophies.webp" alt="The trophy showcase: office level, trophies closest to unlocking, and shelves of pixel-art medals."></td>
    <td valign="middle">
      <h3>🏆 A game on real facts</h3>
      35 trophies, an office level and agent grades, all recomputed from your history: chains closed, reviews passed the first time, quiet nights without a blocked card.
      <br><br>
      One switch turns the game off.
    </td>
  </tr>
  <tr>
    <td valign="middle">
      <h3>📱 Narrow panes and touch</h3>
      Below the size where the room stays readable, the office becomes a list and the decisions get a bottom bar. Controls grow on a touch screen.
    </td>
    <td align="center"><img src="docs/images/mobile.webp" alt="The page in a narrow pane: the office as a list, and the Decisions view with its bottom bar." width="420"></td>
  </tr>
</table>

<sub>Screenshots use a made-up team and made-up projects. The screens themselves are the real ones.</sub>

### Also in the box

| | | |
|:-:|---|---|
| 🕰️ | **Replay & Resources** | Put the office back as it was last night; read the estimated cost, tokens, calls and quota as Hermes recorded them. |
| 🔔 | **Notifications** | Eight kinds of facts (decisions, silent agents, the gateway, scheduled jobs, campaigns, reviews, the LLM cap, trophies) on the messaging apps Hermes already serves, with quiet hours. Off by default. |
| ✨ | **LLM functions** | Ten optional helpers: draft a recruitment, propose a campaign graph, write a card's instructions, decorate the office… All off by default, capped per month, and a model never creates anything without your click. |
| 🌍 | **Three languages** | English, French and Spanish, with plurals, numbers and times written the way each language does. |
| 🎛️ | **Calm when you need it** | Reduced motion and a sober mode stop the walks and the animations; the game layer has its own switch. |

## The states you will see

States are read, never declared. When several apply, the strongest one wins:

| | State | What it means | Where the agent sits |
|:-:|---|---|---|
| <img src="docs/images/states/working.png" width="22" alt=""> | **Working** | A worker of the agent gave a sign of life in the last 2 minutes. A sign is added when another of its cards waits for you. | At its desk |
| <img src="docs/images/states/waiting.png" width="22" alt=""> | **Waiting for you** | One of the agent's cards is blocked: the decision is yours. | At its desk, a sign raised |
| <img src="docs/images/states/stale.png" width="22" alt=""> | **Silent** | A card is running but has given no sign of life for more than 5 minutes. | At its desk |
| <img src="docs/images/states/queued.png" width="22" alt=""> | **Queued** | A card of the agent waits for an unfinished card it depends on, and none of its own is running or blocked. | Common room |
| <img src="docs/images/states/active.png" width="22" alt=""> | **Recent session** | No card, but a chat session touched in the last 10 minutes. | At its desk |
| <img src="docs/images/states/idle.png" width="22" alt=""> | **Idle** | Nothing in progress. | Common room |

An agent that has never run or has no project also rests in the common room. The replay follows the same rule; the replay, reduced motion and sober mode show nobody walking.

## How it works

Officecraft has two halves, installed together by one command:

```mermaid
flowchart LR
  subgraph APP["Hermes Desktop or Webapp"]
    PAGE["<b>Officecraft page</b><br/>desktop/plugin.js"]
  end
  subgraph BACK["Your Hermes backend"]
    GW["Gateway<br/><i>authenticates</i>"]
    AGENT["<b>Agent half</b><br/>hermes_officecraft/"]
    KB[("Kanban boards")]
    PR[("Profiles, sessions,<br/>token usage")]
    OUT["Messaging · plugin LLM API<br/><i>only if you switch them on</i>"]
  end
  PAGE <-- "/api/plugins/hermes-officecraft/" --> GW
  GW --> AGENT
  AGENT -- "reads" --> KB
  AGENT -- "reads" --> PR
  AGENT -- "writes on your click" --> KB
  AGENT -.-> OUT
```

| Half | What it does |
|---|---|
| **Desktop** (`desktop/plugin.js`) | The page, in Hermes Desktop and the Hermes Webapp. Built from `src/` with esbuild; imports only the Hermes plugin SDK and React. |
| **Agent** (`hermes_officecraft/`) | Routes under `/api/plugins/hermes-officecraft/`: read-only views of the kanban, profiles and usage, the actions you send, notifications and the optional LLM functions. |

Every action that writes follows the same five rules:

> **1.** A risk class shown in words (*No risk*, *Reversible*, *Final*) → **2.** a confirmation that names the target → **3.** 6 seconds to cancel → **4.** one action at a time → **5.** the real state read back before anything is reported as done.

## Privacy and safety

- 👀 **Reads by default, writes only what you ask for.** Nothing runs in the background except the notifications and LLM functions you switched on.
- 📋 **Whitelisted fields only.** Shown: profile names, states, counters, timestamps, card and session titles, and the reason a bot gave when it blocked a card (cleaned, at most 280 characters). Never read or shown: card bodies, comments, message contents, file paths, keys, the `SOUL.md` of an existing bot.
- 🧱 **A blocking reason stays on the page.** A bot wrote it, so it is drawn as plain text and never put in a notification, the audit log or a prompt.
- ✅ **You see what you approve.** Before you allow an approval request from the office, the confirmation shows the command exactly as Hermes provides it (already redacted). A command too long to be shown whole can only be refused; a tall one must be scrolled to its end before you can confirm. It is shown, never stored.
- 🧾 **Every action is logged** in an `audit.jsonl` readable by you only, in the data folder Hermes gives the plugin. It holds names and codes: never a comment's text, a title or a command.
- 💸 **LLM functions are opt-in**, each with its own switch. The settings list exactly which fields each one sends to the model. A monthly cap ($1 and 300 calls by default) is checked before every call, and a call that fails on a priced model still counts at its worst cost. What a model receives is marked as untrusted data, and a link in its answer is refused.
- 📵 **No telemetry, no network call of its own.** The plugin talks to your Hermes backend and to nothing else.

<details>
<summary><b>What the plugin touches, in full</b></summary>
<br>

| | |
|---|---|
| **Reads, outside its own folder** | The kanban boards (cards, links, runs, events), the list of profiles and the headers of their skills, session metadata and token usage in each profile's `state.db`, the gateway status and the scheduled jobs. All read-only. |
| **Writes, only on your action** | Kanban cards through Hermes (unblock, comment, create the cards of a campaign, launch or cancel it), a new profile when you recruit a bot, your answer to an approval request. |
| **Writes, in its own data folder** | `audit.jsonl`, the notifier's state, the LLM spending counter. Page settings stay in the browser's local storage. |
| **Sends** | Notifications through Hermes' own messaging, to the recipients you picked. Off until you choose one. |
| **Calls a model** | Only for the LLM functions you switched on, through Hermes' plugin LLM API, with the model set in Hermes (or the one you pick, if you grant the plugin that permission). |
| **Hooks** | `on_kanban_dispatch_tick` (notifications without the page open), `pre_approval_request`, `post_approval_response`. |
| **Never** | Shell commands, credentials or `.env` files, third-party services, self-update. |

Hermes has no public API yet for some of these reads (kanban history, sessions, usage), so the agent half imports a few internal Hermes modules. `hermes plugins validate` reports them as a warning; a Hermes release can break them, and the plugin then says which data is missing rather than inventing it.

</details>

Found a vulnerability? See [SECURITY.md](.github/SECURITY.md).

## Development

```bash
npm ci --prefix dev --ignore-scripts   # esbuild, the only dev dependency
npm --prefix dev run build             # src/ -> desktop/plugin.js (committed)
npm --prefix dev run verify            # bundle up to date, allowed imports, node tests

python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/pytest -q tests/python
```

| Path | Role |
|---|---|
| `src/` | Desktop sources. `src/core/` and `src/scene/` are pure logic, tested under `node --test`; `src/ui/` holds the React views. |
| `desktop/plugin.js` | Generated bundle loaded by Hermes. Never edit by hand. |
| `hermes_officecraft/` | Agent half (FastAPI routes, kanban reads, actions, notifier, LLM functions). |
| `dashboard/` | How Hermes mounts the agent half's routes. |
| `plugin.yaml`, `__init__.py` | Plugin manifest and entry point. |
| `dev/`, `tests/` | Build tooling and test suites. |
| `docs/images/` | The pictures of this page (made-up data only). |

What changed in each version: [CHANGELOG.md](CHANGELOG.md). Contributions are welcome: see [CONTRIBUTING.md](.github/CONTRIBUTING.md).

## License

[MIT](LICENSE)
