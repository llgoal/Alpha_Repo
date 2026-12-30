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
Progress is stored in `localStorage` on the device, and, once the device has opened the sync
link, also on the sync server on the Mac mini (`server/`). Every answer is sent a moment
later; a device that is offline keeps its progress and sends it when it is back. The server
merges what devices send (the latest answer to each fact wins), so two devices never
overwrite each other. A cloud icon in the top bar shows the sync state.

When a device that already has progress connects to a server that also has progress, the
app asks: combine both, use the server's, or use this device's.

### Server setup (Mac mini)

    cd ~/alpha_repo && git checkout main && git pull
    bash times-tables/server/install-mac.sh

It starts the server (port 8767, local only) with launchd, opens it through Tailscale Funnel
on port 10000, and prints the sync link. Open the link once on each device, the device with
the current progress first. Data: `~/.timestables/progress.json`, daily backups in
`~/.timestables/backups/`. Tests: `python3 -m unittest discover times-tables/server/tests`.

## Running
Open `index.html` in a browser, or serve the folder with any static server:

    cd times-tables && python3 -m http.server 8000
