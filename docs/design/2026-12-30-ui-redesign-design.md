# KedaDone UI redesign: design

Date: 2026-12-30. Status: draft for John's approval.
Mockup: https://claude.ai/artifact/Up9PAxpnpTMXCa5obuSUjv (screens 1-6 and the green colour version).

## Intent
Make the app comfortable for ordinary people on a phone, in English and Arabic,
before it goes on Google Play. Today it reads like a desktop admin tool built
around one job.

## Decided by John
- The direction shown in the mockup ("changes are ok").
- Accent colour: green.
- Four tabs: Today, Tasks, Notes, Assistant. Settings and account sit behind the
  round button at the top.
- New users start with the lists Work, Personal and Home.
- Work features (owners, work-order numbers, board view, report) become optional.

## Approaches considered
- Restyle the existing app in place, one screen at a time (picked). Keeps the
  data, the sync and the tests; each step ships on its own; matches the
  "incremental, testable changes" rule.
- Rewrite on a UI framework (React or similar). Cleaner components, but a full
  rewrite of working code, a new build step, and every feature re-tested at once.
- Leave the web app and build a native Android UI. Best platform feel, but two
  codebases and no shared work with the web version.

## Design (Claude's calls unless listed above)

### Look
- Colours: ground #F6F7F4, surface #FFFFFF, text #17201C, secondary text #5B6660,
  accent #0F6B5C, accent tint #DCEFEA, warning text #8A4205 on #FDF1E3,
  delete #A12B1F. Dark mode keeps the same roles with dark values.
- Type: Inter for Latin, IBM Plex Sans Arabic for Arabic, both shipped inside the
  app so it works offline. Body 16px, secondary 13-14px, screen titles 28px.
- Shape: cards 20px radius, buttons 14-18px, chips fully rounded.
- Touch targets at least 44px. Text contrast at least 4.5:1.

### Screens
1. Today: date and greeting; progress card with "Plan my day"; Overdue card with
   "Move to today"; today's tasks; habit tiles. Reminders appear as tasks with a
   time, not as a separate card.
2. Quick add: one add button opens a bottom sheet with Task / Note / Reminder,
   one text field, and chips for date, list, priority and repeat. Plain phrases
   such as "tomorrow 3pm" set the date; the current shortcuts keep working.
3. Tasks: list chips, then tasks grouped by Today, Tomorrow, Later this week,
   Later, No date. One line of detail per task.
4. Task details: its own screen with list, date, reminder, priority, repeat,
   steps and notes. No editing controls inside list rows.
5. Assistant: chat, suggestion chips, messages left today, plans offered as a
   card with "Use this plan".
6. Arabic: every screen mirrored, including Tasks and Settings, which are
   English-only today. Numbers stay in their normal order.

Not in the mockup, designed in the same style as each is built: Notes, Settings,
sign-in, and the first-run empty states (three suggested first tasks instead of
"nothing here").

### Behaviour changes
- Team mode (owners, work-order numbers, board, report) is off for new users.
  It switches on automatically for a board that already uses those fields, so
  John's own board keeps everything.
- Existing categories and tasks are never changed by the redesign. The starter
  lists apply only to a new, empty board.
- Habit streaks are shown without warnings or guilt messages.

## Non-goals for this redesign
- Hour-by-hour timeline view.
- Voice input (the microphone in the mockup): deferred to the Android wrapper,
  where speech input can be tested on a real phone.
- Swipe gestures on rows: after the basic screens are in.
- Renaming files, the storage key or the data shape.

## Build order (each step ships and is checked on its own)
1. Colours, fonts, shapes, the four-tab bar and the account button. Rename the
   visible app name to KedaDone.
2. Today screen.
3. Quick add sheet, including plain-phrase dates in English and Arabic.
4. Tasks list and the task details screen.
5. Assistant screen.
6. Settings and account screen; Team mode switch.
7. Arabic for Tasks and Settings; first-run empty states.

## Checks for every step
- Existing tests keep passing; a page test covers the changed screen.
- Signed-out and signed-in boards load with no data changed.
- English and Arabic, light and dark, at phone width.
- Rollback: revert that step's commit; storage is untouched.
