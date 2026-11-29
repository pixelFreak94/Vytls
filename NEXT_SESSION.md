# Next session brief

Overwritten at every "save progress". Maximum 15 lines.

**Last saved:** 2026-11-29

**State:** 0.8.1 on `main`. Data v4: a meal holds `dishes: [{ name, foods }]` (migrated from dish + foods). Meal sheet is a draft (save keeps, close discards); meals and snacks editable on any day. Settings edits saved dishes/ingredients in a card (`openNameSheet` in `js/today.js`). Report switches fold under "filter". Past-day movements can be added later (`openLateSheet`, `late: true`); they raise A1/A2 on save but are excluded from A2's baseline (`pastDurations` in `js/alerts.js`).

**Do next:**
1. Ask the owner for her iPhone results on 0.8.x (see TRACKER current tasks). Fix one concern per pass.
2. Still open from before: export pdf check; the doctor's answer on snacks and the 2-hour clock.

**Open with the owner:** public or private repo; the quiet note; snacks and the 2-hour clock; Urdu food names in the PDF.

**Watch out for:** any change to `alerts.js`, the counter in `kicks.js` or `openLateSheet` needs every trigger re-tested before commit. Each release bumps VERSION in `sw.js` and `js/app.js`; new files go in `sw.js` FILES.
