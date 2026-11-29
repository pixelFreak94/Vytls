# Vytls — development plan

The spec. Sections are numbered so sessions can open one section instead of the whole file. Reasons for choices are in `DECISIONS.md`; progress is in `TRACKER.md`.

**Design authority:** `REMAKE_App_Design_Manual.md` governs design, UI and UX (look, layout, colour, type, motion, wording, screens, navigation) and overrides this plan wherever they differ; its §28 is the Vytls brief. This plan keeps what the app does: data, timing, rules, alerts. Where a section below has a design counterpart, it is named as "Design: manual §…".

## 1. What it is

A web app added to an iPhone Home Screen. One user. Two logs, tracked in 30-day months: when day 30 ends, the next month starts by itself from day 31, with nothing to set up.

| Log | When | What is recorded |
|---|---|---|
| Blood sugar | On waking after an 8-hour fast, then 2 hours after breakfast, lunch and dinner (4 a day) | Reading in mg/dL, time, and for the three after-meal tests the list of ingredients eaten |
| Baby movements | After each of the 3 meals (after eating or drinking anything except water) | Start time, each movement as a tap, time taken to reach 5 |

Outputs: a 30-day history, flags on out-of-target readings, an alert when movements are low, and a report for the doctor.

Out of scope: accounts, cloud sync, meter connection, calorie or carb counting, medical advice, push notifications.

## 2. How the day works

Design: manual §28.3–§28.5 (rooms, the loading ball, Today as a lifeline).

**First run:** the app works in a browser tab or from the Home Screen. Logging stays blocked until the doctor's phone number is saved in Settings. On iPhone the Safari copy and the Home Screen copy keep separate data.

The Today screen has four cards in time order.

1. **Fasting** — one field for the reading, plus a yes/no "fasted 8 hours".
2. **Breakfast**, **Lunch**, **Dinner** — each card has three steps, done in order through the meal:
   1. **Meal** — add ingredients one at a time; tap "Meal finished" to stamp the time.
   2. **Movements** — "Start counting" opens the counter (§5).
   3. **Sugar** — the card shows "Test at HH:MM" (meal finished + 2 hours); enter the reading when taken.

   Each meal's part of the day has "+ add snack", whether or not the meal itself was logged; it records anything eaten (time, foods, optional note). A snack sits on the lifeline in time order (before or after the sugar step), is not one of the 7, and does not move the test time. Snacks eaten before the test are listed on that reading's sheet, on the History card, in the report and CSV, and count in "foods before readings above target".

**Day rollover:** the app's day runs from 4 am to 4 am, not midnight to midnight. A late dinner's card stays on Today until 4 am so its 2-hour test and movement count can still be logged there. Entries made between midnight and 4 am belong to the previous day's row; their real clock time is still what is stored and shown.

**Typo guard:** a sugar reading below 40 or above 400 asks "Is this right?" before it is saved.

Each step shows one of three states: to do, due now, done. A progress line at the top reads "n of 7 logged" (the 4 sugar readings and 3 movement sessions; meal steps are not counted). The ball rests on the earliest step still open. Steps can be done out of order and any of today's entries can be edited or deleted, with its time adjustable. Arrows at the top step back to earlier days of the month: there, empty steps can be filled in, but logged entries are locked.

## 3. Technical shape

Design: manual §7 (platform), §23 (engineering), §24 (tokens). The file layout below merges the plan with manual §23.1.

- Plain HTML, CSS and JavaScript. No framework, no build, no packages.
- Installable PWA: a manifest and a service worker so it opens full-screen and works offline.
- Hosted on GitHub Pages from the `main` branch root.
- Data in the phone's `localStorage` under one key, as one JSON object. A month of data is a few hundred kilobytes at most.
- Every release changes the version number in `sw.js`, which makes the phone drop its old offline copy and load the new one. The same version number is shown in Settings, so it is easy to check which version she is running.

File layout:

```
index.html            app shell, one <section> per screen
404.html              in-world lost page, self-contained (manual §17.7)
.nojekyll             empty; lets GitHub Pages serve every folder
css/tokens.css        every design value, nothing else (manual §24)
css/base.css          reset, type, room, grain
css/components.css    nav, buttons, sheets, inputs, cells (manual §16)
css/motion.css        every animation and the reduced-motion block
js/store.js           load, save, migrate the data object, incl. ambient and sound switches; nothing else touches storage
js/app.js             start-up order, navigation between rooms, back gesture
js/entry.js           the loading ball (manual §28.4)
js/atmosphere.js      room colour, hour tint, heartbeat and breath
js/audio.js           optional synthesised sound, off by default
js/today.js           Today screen and meal cards
js/kicks.js           movement counter and session timing
js/alerts.js          every alert rule and the alert screen (lead model only)
js/history.js         30-day grid and day detail
js/report.js          doctor report, CSV, backup and restore
js/signin.js          the one-time username (DECISIONS 43)
js/settings.js        settings screen
manifest.webmanifest  name, icons, colours
sw.js                 offline cache
fonts/                Sora, Manrope, JetBrains Mono (woff2, self-hosted) and their licence
icons/                app icons
```

## 4. Data model

```
{
  version: 4,
  settings: {
    startDate: "YYYY-MM-DD",
    lengthDays: 30,
    targets: { fasting: 95, afterMeal: 120 },      // mg/dL, flag when above
    kicks: { goal: 5, windowMinutes: 60 },
    slowAlert: { factor: 2, extraMinutes: 15, lastSessions: 7, minSessions: 5 },  // A2 (§6)
    dayStartHour: 4,                               // the app's day runs 4 am to 4 am
    doctorPhone: "",                              // for the alert's call button; logging is blocked until set
    ambient: true,                                 // AMBIENT switch (manual §13.6)
    sound: false,                                  // synthesised sound, off by default
    lastBackupAt: null                             // for the "Back up your data" line (§8)
  },
  days: {
    "YYYY-MM-DD": {
      fasting: { value, at, fasted8h },
      meals: {
        breakfast | lunch | dinner: {
          dishes: [{ name: "Chicken biryani", foods: ["rice, 1 cup", "chicken"] }],  // one or more; v4 (was dish + foods)
          note: "",                                 // optional; readings carry an optional note too
          finishedAt,
          sugar: { value, at },
          kicks: { startedAt, taps: [timestamps], endedAt, outcome, leftAt },  // leftAt: she left a running count
                                                    // a late entry adds late: true, count, enteredAt, and taps: [] (§5)
          snacks: [{ at, foods: [], note }]          // eaten after this meal; v3
        }
      }
    }
  },
  foodHistory: ["rice, 1 cup", ...],                // for suggestions, most used first
  dishes: [{ name, foods }],                         // a dish name brings back its ingredients; most used first
  alerts: [{ at, rule, meal }]                      // record of alerts shown
}
```

- `outcome` is one of `reached`, `window-expired`, `ended-early`.
- All times are stored as timestamps. Everything shown on screen is calculated from them.
- `version` lets `store.js` upgrade old data if the shape changes. Never change the shape without a migration.

## 5. Movement counter

Design: manual §28.6.

- Full-screen, one very large "Felt a movement" button, the count ("3 of 5"), time since start, and an undo for a mistaken tap.
- No clock on screen: each tap shows its time. The first movement tap starts the count and its window, which runs out of sight (DECISIONS 52). Nothing is saved before that tap.
- The session survives closing the app: on reopening, elapsed time is worked out from `startedAt`.
- Ends when the 5th tap lands (outcome `reached`, time taken is saved) or when the window passes (outcome `window-expired`).
- "End early" asks for confirmation and saves outcome `ended-early`. An early end with fewer than 5 is not counted as a completed session, is shown as incomplete in History, and triggers A4 (§6).
- Only one session can run at a time.
- The iPhone back swipe does nothing on the counter. "Leave" closes the screen; the count keeps its taps and keeps running on its timestamps (A1 still fires on time), and she returns to it from Today. It does not reopen by itself at launch.
- An unfinished count (`ended-early`) on today can be counted again (a fresh count replaces it) or cleared. Finished live counts (`reached`, `window-expired`) are never edited: they feed the alerts.
- On a past day, a count can be added later by hand: start time, movements (up to the goal) and, at the goal, minutes taken. Below the goal it is saved as `window-expired`. It is marked "added later" everywhere, can be edited or deleted, raises A1 or A2 on save like a live count, and is never part of A2's "usual" (DECISIONS 59).

## 6. Alerts (safety-critical)

Design: manual §28.9. The rules and triggers below stay under the Safety rules in `CLAUDE.md`.

One alert screen, full-screen red, cannot be missed: **"Contact your doctor!"** It has a "Call doctor" button (dials the number from Settings), the supporting line "If you can't reach them, go to the hospital.", and a "Close" that needs a deliberate tap. Every alert shown is recorded in `alerts`.

Triggers:

| # | Trigger | Rule |
|---|---|---|
| A1 | Goal not reached | A session's window passes with fewer than 5 taps. Fires when the window ends if the app is open, otherwise the moment the app is next opened. |
| A2 | Slower than her usual | A session reaches 5, but took more than twice her median time over her last 7 completed live sessions (late entries excluded), and more than 15 minutes longer than that median. Needs at least 5 completed sessions before it can fire. |
| A3 | She notices it herself | A permanent "Baby moving less than usual?" control on Today (a small red circle, DECISIONS 53) and on the counter (a full-width pill) opens the alert screen directly. |
| A4 | Ended early below the goal | Ending a session early with fewer than 5 taps asks "Is the baby moving less than usual?". Yes opens the alert screen; No closes the session as incomplete. |

Notes:

- A2's numbers are starting defaults chosen by us, not medical thresholds. They stay adjustable in Settings (DECISIONS 47).
- A web app cannot sound an alarm while closed. A1 therefore depends on her reopening the app; the session card on Today shows a red "Window passed" state so it is seen immediately.
- Sugar readings above target are highlighted in amber, with no alert screen. There is no "low reading" flag.

## 7. History

Design: manual §28.10, state colours §28.8.

- A 30-row grid for the current month, one row per day, seven cells: fasting, then sugar and movements for each meal. Arrows switch to earlier months.
- Sugar cells show the number; amber when above target. Movement cells show minutes to reach 5; red for `window-expired`; grey for missing or incomplete.
- Tapping a day opens that day's card over History. Its steps open right there and return to the card; empty entries can be filled in; logged readings and counts on past days are locked, meals and snacks stay editable on any day (DECISIONS 32).
- Trends: animated daily charts (fasting and after-meal average against the targets; minutes to the goal, with passed windows marked) and weekly averages, numbers only (DECISIONS 55). Built in `js/trends.js`.
- A "foods before high readings" list: ingredients ranked by how often they appear in meals followed by an above-target reading, with the count shown beside how often each was eaten overall.

## 8. Report and backup

Design: manual §28.10.

- **Doctor report** — a print-styled page (iPhone Share → Print → save as PDF), one month at a time with the month selectable: date range, the grid, averages per test slot, number of above-target readings, movement sessions with outcomes, alerts shown.
- **CSV** — one row per day, for opening in a spreadsheet.
- **Backup** — exports the whole data object as a file through the iPhone share sheet. **Restore** loads it back after a confirmation that it replaces current data.
- Today shows a gentle "Back up your data" line when the last backup is over 7 days old.

## 9. Settings

App version, start date, day start hour, sugar targets, movement goal and window, A2 numbers, doctor's phone number, backup and restore, and "Erase all data" behind a typed confirmation.

## 10. Reminders

The app cannot remind her while closed. Setup guide for the owner (written in Phase 7): iPhone Clock alarms for the fasting test, and a note that each after-meal test time is shown on its card once "Meal finished" is tapped.

## 11. Design

All design, UI and UX follow `REMAKE_App_Design_Manual.md`, Temple register; §28 is the Vytls brief. Kept here because the manual agrees: colour is never the only signal (§28.8); numeric keypad for readings (§28.5); respects iPhone text size, the notch and the home indicator (§8.2, §10.4); main actions in the thumb's reach (§6, §14.1).

## 12. Build phases

| Phase | Delivers | Lead / delegate |
|---|---|---|
| 0 | Repo, the six project files, GitHub Pages switched on | Lead |
| 1 | Design foundation (tokens, fonts, room colour, loading ball, nav capsule), app shell, navigation, `store.js`, Settings basics incl. doctor's number gate, install-first screen | Lead designs the data layer; Sonnet builds the shell and foundation from manual §28, §7–§16, §24 |
| 2 | Today screen: fasting card, meal cards, sugar entry, target flags | Sonnet from §2 |
| 3 | Ingredient list with suggestions | Sonnet |
| 4 | Movement counter and session timing | Sonnet builds the UI from §5; lead reviews timing |
| 5 | Alerts A1–A4 and the alert screen | Lead only |
| 6 | History grid, day detail, foods-before-highs list | Sonnet |
| 7 | Report, CSV, backup and restore, reminder guide | Sonnet; Haiku for the guide's formatting |
| 8 | PWA: manifest, icons, offline cache, in-world lost page `404.html` (served offline too) | Haiku for boilerplate; lead checks the cache logic |
| 9 | Test on her iPhone, fix, polish | Lead triages; fixes delegated by size |

Each phase ends with the app working and deployed, so she can start using it from the end of Phase 2 while the rest is added.

## 13. Testing

- Every phase: open in a phone-sized browser window, run the phase's flows, reload to confirm data survives.
- Alerts: each trigger tested by hand with made-up data, including closing the app mid-session and reopening after the window.
- Data safety: backup, erase, restore, and compare.
- Before calling it finished: a full day of 7 entries on the real iPhone, installed from the Home Screen, with airplane mode on.

## 14. Risks

| Risk | Handling |
|---|---|
| Phone storage cleared, app deleted or phone replaced | Weekly backup prompt; restore from file |
| Entries made in Safari before installing are left behind | Install-first screen blocks logging in Safari (§2) |
| Phone keeps showing an old version after a fix | Version number changed on every release and shown in Settings (§3) |
| A1 not seen because the app stays closed | Red state on Today on next open; A3 button |
| A2 numbers wrong for her | Adjustable in Settings; A1 and A3 do not depend on them |
| Late or forgotten entries | Every entry's time is editable; missing cells show clearly in History |
| A bad update breaks the app mid-month | Small commits; data shape versioned; test before pushing to `main` |
