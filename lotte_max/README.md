# Lotto Max Stats

A single-page app that loads every Lotto Max draw since the first one (2009-09-25). The top of the page shows
one pick for the next draw. Each number is scored by how far its draw count sits above chance over all draws
(50%), the last 300 draws (30%) and the current 7 of 52 game (20%); the line then favours pairs and triples that
came up together unusually often. Everything else sits under "More stats and tools":

- how often each number was drawn (bar chart, top 20, "overdue" list)
- the most common pairs and triples
- "predicted" lines from four methods (hot weighted, combo builder, overdue, pure random)
- a walk-forward backtest that compares those methods against pure luck
- the full draw history with a search box

**Honest note:** draws are random and independent. Past frequency does not predict future draws, and the
backtest shows every method lands at roughly the same average as random picks. It is a stats toy.

## Game eras

| Period | Game |
| --- | --- |
| 2009-09-25 to 2019-05-13 | 7 of 49 |
| 2019-05-14 to 2026-04-13 | 7 of 50 |
| 2026-04-14 onward | 7 of 52 |

Use the "Draws to analyse" selector to look at one era at a time; mixing eras makes the higher numbers look "cold"
simply because they had fewer chances.

## Files

- `index.html` - the page (no build step, no dependencies)
- `results.json` - main draws, newest first: `{"drawDate", "drawNumber", "numbers", "bonus"}`
- `update_data.py` - rebuilds `results.json` from the official BCLC (PlayNow) history file

## Run it

The page fetches `results.json`, so open it through a web server rather than as a file:

```sh
cd lotte_max
python3 -m http.server 8000
# then open http://localhost:8000/
```

## Refresh the data

```sh
cd lotte_max
python3 update_data.py                 # downloads the latest LOTTOMAX.zip from playnow.com
python3 update_data.py --csv FILE      # or use a LOTTOMAX.csv / .zip you downloaded yourself
```

Only the main draw is kept (MaxMillions draws are skipped).
