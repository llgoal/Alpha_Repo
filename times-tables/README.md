# Times Tables Trainer

A kid-friendly web app for learning and memorizing the multiplication table up to 12 x 12.
Plain HTML, CSS and JavaScript: no build step, no server code, works offline once loaded.

## Modes
- **Daily Review**: spaced repetition. Each fact (3 x 7 is the same fact as 7 x 3) sits in a
  box from 0 (not seen) to 5 (mastered). A fast correct answer moves it up a box, a wrong
  answer sends it back to box 1. Boxes come back after 0, 0, 1, 3, 7 and 21 days. Each session
  has 15 questions: facts that are due first, then new facts in an easy-first order
  (1, 2, 10, 5, 11, 3, 4, 9, 6, 8, 7, 12).
- **Learn**: one table at a time, with a tip, skip counting, a dot picture for each fact and
  a "hide answers" self-test.
- **Practice**: pick any tables and 10, 20 or 30 questions. Weaker facts come up more often.
- **Speed Round**: as many as possible in 60 seconds, best score is kept.
- **My Progress**: 12 x 12 color map, trickiest facts, last 7 days.

After a wrong answer the app shows the answer and a strategy hint, and the child types the
right answer before moving on. The missed fact comes back a few questions later.
Correct answers slower than 6 seconds count as right but do not move the fact up.

In Practice and Speed Round, facts that are often answered wrong (the "trickiest facts")
come up much more often, and Practice has a "Practice my trickiest facts" round.
A fact moves up at most one box per due date, so a long practice session cannot mark it
mastered in one day.

Number buttons react on touch-down and the page turns off double-tap zoom, so typing 22 or
33 on a phone is two quick taps, not a zoom.

## Progress and sync
Progress is stored in `localStorage` on the device and, once the device is connected, in a
secret GitHub Gist (`times-tables-progress.json`) on Leon's account. There is no server: the
page talks to the GitHub API directly. Every answer is sent a few seconds later; a device
that is offline keeps its progress and sends it when it is back. Each sync reads the gist,
merges (the latest answer to each fact wins, day counts and stars keep the larger number, a
reset wins over older data) and writes it back, so two devices never overwrite each other.
GitHub keeps every revision of the gist, which doubles as a history and backup.
A cloud icon in the top bar shows the sync state.

### Setup
1. Make a fine-grained token at https://github.com/settings/personal-access-tokens/new :
   Account permissions, Gists: Read and write. Nothing else is needed.
2. On the device that has the current progress, open Settings, paste the token, Connect.
   The app finds or creates the gist and uploads the progress.
3. Settings then shows a sync link. Open it once on every other device. If a device already
   has progress, the app asks: combine both, use the progress on GitHub, or keep this device's.

The token is kept in the browser's storage on each device; treat the sync link like a
password.

When the token expires, sync stops (the cloud icon turns into a warning) but every device
keeps its progress. Make a new token the same way, then paste it in Settings on one device
and open the new sync link on the others.
