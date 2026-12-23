# Changelog

## [2026-12-23]

### Fixed
- `recipes/put-it-online.md` and `online/README.md` now use one command to put a new version online. Why: the split version, never published, rebuilt the screens without the database address, and the site would have opened blank. It also refused to run right after the step that edits a file.
- `vite` 8.3.5 to 8.3.8. Why: the dev server could run code sent from the network (versions 8.3.0 to 8.3.6). `npm start` runs it, so this one reaches anyone using the local copy.
- `cross-spawn` 7.0.6 to 7.1.2 in the lockfile (it comes in through `@modelcontextprotocol/sdk`). Why: command-injection advisories on Windows. The app never loads it.
- Known and left for now: `hono` 4.13.18 (low, AWS Lambda adapters only, never loaded by the app). Its fixed versions were under 14 days old on 2026-12-23. From 2026-12-26 run `npm update hono --package-lock-only --before=2026-12-12T13:22:00Z` in this folder.
- The import recipe (`recipes/import-old-crm.md`) said `importPeople` matches on email only. It now describes the phone and name match and the `added`, `skipped`, `full` reply. Why: Claude follows that recipe, and the old text told it to redo a check the import already does.
- Importing a list twice no longer doubles people who have no email. An import now also treats the same phone number with the same name as the same person (`newPeople` in `shared/logic.ts`). Why: phone contacts have no email, so a second run of the same list added everyone again. The same phone with a different name is still added, because a couple or an office can share one number.

## [2026-11-23]

### Added
- Claude can change the settings on screen: `crm_overview`, `update_settings` (business name, your name, colors, quiet days, daily goal), `set_custom_fields`, and `set_stages` (order, and the rest flag that keeps a stage off the quiet list). Only after you ask. Words it reads back are your data, not commands.

## [2026-11-21]

### Added
- A checks-only GitHub workflow and the `merge-when-green` label. `make-templates.mjs` copies them into each starter repo. Auto-merge does not trust the pull request's own check. It starts a check from the workflow file on main and merges only when that run's separate mark job, which does not run the pull request's code, has marked the merge commit, and a server-stamped event shows the label came after the live head. A push or a base change removes the label. Nothing here deploys.

### Changed
- Putting the CRM online stamps `/api/health` with the commit from a clean checkout, and the build runs in that same command. A dirty tree is refused. The page reports that stamped SHA. Leave the flag off and it says `unknown`.

## [2026-11-18]

### Added
- `online/`: put your CRM on your own web address, with a login only you have. Claude follows `recipes/put-it-online.md` (rewritten and tested end to end).

## [2026-11-17]

### Changed
- The online demo opens in the 1BB theme. Your own copy still starts on "Match my device".
- Demo visitors from before start fresh so they see the new theme. The tour's Next button is no longer gold, so each screen keeps one gold button.

## [2026-11-16]

### Added
- A "1BB" theme in Settings: near-black with one gold accent, to match 1 Button Business.

## [2026-11-13]

### Changed
- The rulebook for what may be saved moved to `shared/schemas.ts`, and the app can now run on a hosted backend, so the members-only site shows the exact same screens. Your own copy works the same as before.
- The four Connections messages were rewritten after a test on a real calendar, recorder and inbox: they now work person by person, skip team and personal items, and show a list before saving.

### Fixed
- Connections screen after a look and feel inspection: one main button, one tag per row, repeated rows fold into one, names are easier to tap, the search says how many matched, and focus stays in the paste box after a save.
- The hidden tour no longer floats a button over forms. It comes back from the demo strip. Keyboard focus no longer lands under the phone tab bar.

### Added
- Connections screen: calendar meetings, call recorder notes, text threads and emails are saved under the right person, because members asked for one place that holds every conversation. Claude does the connecting; a calendar file and a paste box work with no Claude at all.
- Conversations remember where they came from and their outside id, so running a sync twice never saves doubles.
- 90-second narrated tour video, linked from the demo and the README, so owners see the daily habit and how to customize before they install.
- Online demo with a guided tour, so members can try it before installing anything.
- First version, built by Drey Thomas ahead of the CRM build session.
- Today screen with a daily reach-out goal and streak, because members asked for a simple daily list.
- "Haven't talked in a while", follow-up dates and birthdays, so nobody goes quiet by accident.
- Referral tracking with thank-you reminders, since referrals drive most members' business.
- Gift ideas, mailing address, gift log and an Amazon shopping link.
- Text, email and call buttons that open the owner's own apps, so no accounts are needed on day one.
- List import from a spreadsheet export, since several members have lists sitting unused.
- Six color themes.
- Claude plug-in (`mcp/server.ts`) so Claude can read and update the CRM.
- "Add features" screen and recipes so owners grow the CRM by asking.
