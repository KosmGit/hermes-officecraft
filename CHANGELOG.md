# Changelog

All notable changes to Officecraft are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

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

- Scene: an agent that walks through the common room is drawn in front of the furniture it passes in front of and behind the furniture it
  passes behind, wherever it goes (it used to vanish under a screen, a shelf or the sofa it walked in front of), and no longer
  walks through the tree or the pumpkin of the season.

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
