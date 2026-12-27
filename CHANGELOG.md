# Changelog

All notable changes to Officecraft are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.3.4] - 2026-12-27

### Fixed

- Common room: a bot facing you on a sofa or a stool has its legs down to the floor (on a stool it floated, the seat showing
  under its torso), and one on a bean bag sits cross-legged on it. One that fell asleep by the shelves keeps its book open on its lap.
- Common room, bots seen from behind: the arms of a sleeper, a reader or a player stop at the sleeves on the edges of the back
  (they read as hands clasped behind it), a bot at a table sits on its stool, and hair has strands instead of looking like a cap.

## [0.3.3] - 2026-12-17

### Changed

- `requires_hermes` is now `>=0.23.0,<2.0.0`: a new Hermes 1.x release no longer refuses the plugin until the range is moved.
  The ceiling before Hermes 2 stays, since the plugin still reads private core modules
  ([#2](https://github.com/KosmGit/hermes-officecraft/issues/2)); each new Hermes release is checked against the plugin instead.

### Fixed

- Hermes Desktop 1.0 on Windows and Linux: the header buttons at the top right (resources, recruit, campaign, settings) and the
  replay drawer no longer sit under the window's minimise, maximise and close buttons.

## [0.3.2] - 2026-12-12

### Fixed

- Common room: a bot seen from behind shows its back. One that dozes no longer has its folded arms and hands drawn
  across its back, and the book of a reader and the blanket of a napper are hidden by the back too.

## [0.3.1] - 2026-12-11

### Fixed

- Hermes Agent 1.0.0: `requires_hermes` admitted `>=0.23.0,<0.27.0`, a ceiling on a release line that never shipped —
  Hermes went from 0.23.6 straight to 1.0.0, so the current stable refused the plugin with
  `requires hermes >=0.23.0,<0.27.0, running 1.0.0` and nothing registered. The range is now `>=0.23.0,<1.1.0`.
  No code change was needed: every core entry the plugin reaches is still there in 1.0.0 with the same shape —
  the three hooks (`on_kanban_dispatch_tick`, `pre_approval_request`, `post_approval_response`), the two auxiliary
  tasks (with `inherit_from`), `ctx.llm.complete_structured` and its keyword arguments, the capability ids
  `llm.model_override` / `llm.provider_override`, the kanban / profile / session / usage reads, and the dashboard
  `plugin_api.py` router mount. `hermes plugins doctor` passes on a stock 1.0.0 install, and the read routes answer
  with real boards, profiles and sessions.

### Changed

- README: the version badge said 0.2.0 while the manifest said 0.3.0; it now follows the release.

## [0.3.0] - 2026-12-01

### Changed

- Scene and replay: an agent that does not work (resting, queued, never run, unknown, or without a project) now sits in a common
  room made of corners (sofa, screen, table, armchairs, foosball, bean bags, coffee) instead of at its desk; its desk, on the island of
  its project, stays reserved and dark. Islands never move with who works. The replay uses the same rule and the same desks as the live view.
- The common room lives. Each resting agent does something on its place (console, meal, book, board game, foosball, coffee; a nap on the
  sofa) and, live only, about every two minutes walks to another free corner for 15 to 35 s and back to its own place, through the
  aisles (never through a desk, a wall or another agent). An agent whose card starts or ends walks between its desk and the room.
  The turns come from the name and the time, so two windows show the same room. The replay, reduced motion and sober mode show nobody
  walking. The corners are furnished (a screen with a small game, a laid table, a foosball table, a board game, a tea bar).
- Only an agent that sleeps keeps the white "zz" drawn beside its head: who plays, eats or reads says it does not work by what it does. Its label in the scene no longer carries a second,
  grey sign (the list, the Team list, the legend and the sheet still do).
- Agent sheet: every card it lists, and the Model field, show one plain model name, the one assigned to that card
  (the model the card sets, else the agent's default; "—" when unknown). No more "imposed by" mark or default line.
- Campaign chain templates list the cards they will write, each with its own bot menu (the roster in order for
  Phases and Simple chain), and a "Same bot for all" button.
- Scene: the name label of an island (and the common room's) never covers a desk, a chair, a character or another label. It hangs under
  the front edge of its rug where the floor is free and otherwise sits on its project's whiteboard at the top of the back wall, whose top
  bar now wears the colour of the rug. A name too long for the room it finds is cut with an ellipsis (the whole name stays in the tooltip
  and the accessible name); with no room at all the label folds into its ring.
- README: a new banner, a guided tour with the common room, the sign of each state, a diagram of the two halves; every
  screenshot retaken on the current office.

### Fixed

- Installing from Git no longer stops on Hermes' security scan: a joined emoji in a README heading carried an invisible character,
  which the scan rates as a risk (verdict "caution", install asked for `--force`).
- A span or an age just under an hour (59 min 30 s to 59 min 59 s) reads « 1 h », no longer « 60 min ».
- Usage by day: where the clocks go forward at midnight, the first hour of every past day is in its bar on the day of the change.
- An agent whose last activity is in the future (a clock set back) is no longer shown as working or active.
- A card status named like a member of Object (`constructor`, `toString`) no longer breaks the count of a board or the order of a project's cards.
- The « partial » chip lists a source once when it reports several unknown reasons.
- Approvals: the page reads a request's id by one rule (trimmed, `request_id` else `prompt_id`) when it stores it and when it checks it is gone, so « no longer pending (verified) » is not said of a request still waiting.
- Approvals: with more than 10 sessions holding a request, each round reads the next sessions; none is left unread.
- No more duplicate list keys in the description revision, the campaign checks and the usage quota gauges.
- Live read: a board whose rows raise anything other than a database error (an infinite date, a deeply nested payload) is skipped and
  flagged as partial like a locked one, instead of emptying every board of `/live`; a board whose cards table has no `created_at`
  column is read; the implicit `default` board without a database yet is no longer flagged as a partial read at every refresh.
- Internal listing sources are read from where Hermes keeps them now, then from the older module, then from the built-in list.
- Gateway and cron fields (`activeAgents`, `enabled`, `last_status`, `failure_streak`) are served only when they have the expected type.
- The plugin says in the log which hook Hermes refused to register, and the other hooks are still registered.
- Orders: an order id that left the in-memory replay table is looked up in the journal before it runs again, and the same order sent
  again while it is running gets `in_progress` instead of `busy`.
- Usage and replay: profiles past the 30th are flagged as partial (replay runs are no longer labelled `no_store`), and the replay's
  silences are bounded like its other lists.
- Notifications: the gateway's last sign of life is refreshed even while no recipient can be listed, so the "was stopped" message dates
  the stop from the real last pass.
- Trophy “On time”: a run that carries no card id (a board whose runs table has none) is no longer taken for a new attempt of an already-run card, so it no longer breaks the series.
- Agent sheet, “Revise the description”: the revision stays available after the Agent tab is closed (tab change, closed drawer, folded panel); it is dropped only on Apply (even when the tab was closed during the undo window, so it is never offered again for a revision already applied) or Ignore.
- Narrow view: Escape closes the side drawer by the same rule as the dialogs, so an Escape that ends an input-method composition, carries a modifier or was already handled by a field no longer closes it.
- Campaign editor: “Rewrite the instructions” and “Review the draft” refuse a card with no title, no bot or (rewrite) no objective on the spot, naming what to fill in, instead of reporting that the agent half did not answer.
- LLM functions: an HTTP 400, 413 or 422 from the agent half has its own message instead of “did not answer”.
- LLM functions: the text sent to the model is cut by characters, not by UTF-16 units, so an emoji at the cut is no longer split in two (which the server refused).
- Common room: it always has one place more than there are agents (a team of 3, 6, 10, 13 or 20 filled it exactly and nobody went for a visit).
- Common room: an agent that gives up a visit because the time block is nearly over no longer carries its retry count into the next block, so a page open for a long time shows the same room as a fresh one.
- Common room: an agent whose card ends no longer shares its place with the visitor it sends home for one second; the visitor leaves in the same step.
- Scene labels: the label of the selected agent stays on the stage instead of sticking out past the right edge on a crowded scene.
- Assisted functions: a call that succeeded on a model with a known price but whose cost came back unknown is now counted at the
  worst cost reserved for it, as a failed call is; the dollar cap is no longer passed by a run of calls booked at 0 $.
- Assisted functions: on the default route the dollar guard takes the largest last cost of any function, not only that of the
  function being called, so two functions can no longer pass the cap together.
- Settings (LLM tab): a function is shown as capped when the server would refuse it, since the page now takes the same largest last
  cost of any function; no more "ready" function that answers "monthly cap reached" on click.
- Assisted functions: the answer kept for an id belongs to the function it was given on; the same id on another function is
  answered by that function instead of replaying the first answer.
- Usage: a price lookup that failed is no longer remembered for the whole life of the process (an unknown price is asked again
  after five minutes), and lookups respect the read's time budget; what could not be priced in time is reported in `partial`.
- Notifications: a cron file Hermes cannot read costs only the recipients of its own profile (it used to hide those of every profile listed
  after it, so the recipients vanished from the page). A partial read is logged as a warning (once per 10 minutes) and flagged to the page,
  which says so.
- Notifications: a recipient saved on a type but not listed by Hermes for one read is kept and shown as "not found" (it used to be dropped from
  what the page was served), and a change (quiet hours, a switch) posts only the routes it touches, so a degraded read followed by one click
  no longer erases every saved recipient.
- Scene: an agent that walks through the common room is drawn in front of the furniture it passes in front of and behind the furniture it
  passes behind, wherever it goes (it used to vanish under a screen, a shelf, the sofa, the mascot or the tree it walked in front
  of), and no longer walks through the tree or the pumpkin of the season. The tree now stands behind your desk (it hid the desk's
  papers and its flag).
- Scene: the chair of an empty desk, pulled back from it, is no longer walked through and no longer drawn over a walker who passes in
  front of it: the agents' ways keep clear of it (an agent steps out of its seat sideways and goes along the wall behind the back row), and
  each pulled chair is drawn on its own in depth order, inside the wash of the project filter.
- Scene: the page draws every image into one buffer per scene size, however often the common room makes its layout again (it did so at every start
  and end of a walk: 55 buffers of 0.8 MB in 5 minutes at 3 projects and 15 agents); the last three sizes are kept.
- Scene: the sprite and the glow of each agent are kept (bounded) instead of built again at every image; the pixels are the same, and an image
  costs 40 % less at 12 projects and 40 agents.
- Scene: a page that comes back after a while replays the common room in shares of 16 ms between two images instead of up to 104 steps of
  planning inside one image; the room it ends on is the same, to the byte.
- Scene: a walker is no longer covered by a piece of the room that stands behind it (1 to 3 px of a rim or a shadow, seen on one island with 40 agents).

- Campaign window: a link that had to go round a row no longer disappears from the graph; a template asked for 0 cards writes its
  minimum; a campaign of 40 cards with full instructions is no longer refused for its size; a failed launch is shown and the 6 s
  cancel stays reachable when the campaign window is closed.
- Scene: an island label filters its project when clicked; it no longer lands on an agent standing behind it; labels and agents of
  the common room follow the room at once when a project is added; a walker goes round the season's tree.
- Notifications: a recipient Hermes does not list for one pass keeps its memory (what happened meanwhile is told when it is back);
  a scheduled job that delivers to several places gives one recipient per place; the "call cap reached" alert counts what the cap counts.
- LLM budget: typing "1,000" in a cap is refused instead of read as 1; a positive cost is never shown as zero.
- Durations and dates: no more "1 h 60" or "60 minutes ago"; the usage chart and the replay graduations are right on the days the
  clocks change, and the chart no longer leaves the last second of a day out.
- Approvals: a request seen again keeps the answers it allowed; a second click while an order is out asks nothing.
- Settings: one failed re-read no longer replaces the LLM or Notifications tab by "unavailable", and no longer brings back the
  settings from before a save. Agent sheet: a revision read for one agent is never shown on another.
- An order already handled is not run again when it is replayed while the journal loads after a restart; one damaged line no longer
  makes the journal unreadable.

### Security

- Notifications: a card code that is a domain, a "/command", an "@name" and a dotted address in a title are no longer left tappable.
- The monthly LLM cap stays closed when the spending cannot be read (it was read as an empty month, then written back).
- Cancelling a campaign never archives a card another author put under the campaign's key.
- A text written by a model may not hold an address with its port nor a Markdown link.

## [0.2.0] - 2026-11-25

### Added

- **Queued**, a new state: a bot whose card waits for an unfinished card it depends on is no longer shown as idle. Its
  sheet names the colleague it waits for and the head of the queue; selecting it outlines the agents upstream.
- The reason a bot gave when it blocked a card, on the decision card (cleaned, at most 280 characters, never sent
  anywhere else). A decision that holds other bots back says how many.
- A sign on a working agent that also has a card waiting for you, in the scene and in the Team list.
- Card titles instead of technical identifiers in the agent sheet and the Log.

### Changed

- Header: Replay, Resources, Recruit and Campaign carry their label on a wide window; the game badge is quieter and
  the decisions counter stands out when there is something to decide.
- The bar under the office stays on one row: selecting an agent no longer moves the scene.
- Recruit: the title comes before the identifier, and the bot type folds into one line.
- Settings: three tabs instead of five (Game and Replay join General). Stored settings are unchanged.
- Resources opens on the estimated cost.
- Larger controls on touch screens; plurals, numbers and times follow each language.
- The game is recomputed only when what it reads changes, and the scene redraws only when what it draws changes.

### Fixed

- Scene: a bot that works sits on the island of the card it is running; a newer card waiting for it on another project no longer
  moves it there.
- Notifications were no longer sent on recent Hermes versions (the sending module had moved).
- The header no longer overflows, at any width or in any language.
- Keyboard and screen readers: focus returns to a visible control, the More menu is a real menu, one live region.
- A past day in Resources is kept only once it can no longer change.

### Security

- Approvals: a command that Hermes cut, or that is missing, can only be refused; a command taller than its frame must
  be scrolled to its end before it can be confirmed.
- LLM cap: a call that fails on a priced model is counted at its worst cost, so failures cannot walk past the cap.
- Every LLM call tells the model that the data it receives is untrusted; an address without a scheme (an IP, a
  `host:port`, `//host`) in an answer is refused like any other link.
- Audit log: a value that is not shaped like a name or a code is dropped, and the same line sent twice at once is
  written once.
- Nothing is notified while the notifier's state cannot be written.
- Assignee and pinned model of a card are cleaned and bounded like its title.
- CI checks that the lockfile resolves from the npm registry only; Python dev dependencies are pinned exactly.

## [0.1.0] - 2026-11-18

First public release.

### Added

- The isometric pixel-art office: one desk per Hermes profile, one island per kanban board, states read from Hermes
  (working, recent session, waiting for you, silent, idle), day and night, light and dark themes.
- A side panel with four tabs: Decisions, Team, Projects, Log.
- Actions from the office: unblock and comment a card, answer approval requests, recruit a bot. Each with a risk
  class, a confirmation, six seconds to cancel and a line in the audit log.
- Campaign editor: a graph of cards created in one write, four chain templates, guards, Launch and Cancel.
- Replay of a past moment and Resources (tokens, calls, costs and quota as Hermes recorded them).
- Notifications on the messaging apps Hermes serves (eight types, quiet hours, off by default).
- Game layer: 35 trophies, office level, agent grades, with a sober mode.
- Ten optional LLM functions, off by default, with a monthly cap and a strong and a light model.
- English, French and Spanish.
