# Wuxing Wardrobe

A daily outfit page based on BaZi (birth chart) and the five elements. Chinese interface.
Plain HTML, CSS and JavaScript: no build step and no server. Birth details, clothes and the
log stay in the browser's storage on the device.

Live: https://llgoal.github.io/Alpha_Repo/bazi/

## What it does
- **Today**: the element colours that suit the chart on that day, and a full outfit drawn in
  them. Tap a piece to swap it, ask for another look, or record the outfit and rate the day.
- **Calendar**: the best colour of every day of a month, and the outfit log.
- **Closet**: clothes with a photo or a drawing. The colour comes from the middle of the photo
  (tap the photo to pick another spot) and decides the element, which can be changed by hand.
- **Chart**: four pillars, element balance, how the birth time was corrected, backup files, and
  an optional check against BaZi Lab. The check sends the birth time there, only when pressed.

## Files
- `calendar-data.js`: start of every solar month (to the minute) and every lunar year, 1900 to
  2100. Made by `tools/make_calendar_data.py`.
- `engine.js`: chart, scores, colours and outfits. No page code and no text.
- `garments.js`: drawings of clothes. `app.js`, `styles.css`, `index.html`: the page.
- `zh-CN.json`: every Chinese word. The code is English only, and a test checks that.
- `tests/`: `node --test bazi/tests/engine.test.js`. `reference.json` has 659 charts that two
  calendar libraries (lunar_python and sxtwl) were used to make and cross-check.

## How the chart is made
1. The clock time at the birthplace becomes an exact instant, using the browser's time zone
   data, so past daylight saving (China 1986 to 1991, for example) is taken off.
2. Year and month pillars change at the exact minute of the solar term.
3. Day and hour pillars use true solar time (longitude and equation of time), or standard
   clock time if that is switched off. From 23:00 the hour belongs to the next day's first
   hour. Whether the day pillar changes too is a setting; the default is midnight.
4. Without a birth time the chart has three pillars.

## How colours are chosen
Each element gets the sum of four parts:
- **Chart** (up to 0.8): how strong the day master is, from stems and hidden stems with the
  birth month counting most. Weak charts favour what supports it, strong charts what uses it
  up. Scarce elements gain a little; winter births gain fire and summer births water.
- **Day** (up to 0.65): whether wearing the colour turns up or down the elements of that day's
  pillar, and whether those suit the chart.
- **Occasion**: a small push, such as metal and water for work.
- **Log**: average rating of days on which the element was worn, small until there are many.

This is a simplified reading. Special charts that follow their strongest element are not
treated separately.

## Updating
Raise the `?v=` numbers in `index.html` when a file changes, and `VERSION` in `app.js` when
`zh-CN.json` changes, so phones do not mix old and new files.
