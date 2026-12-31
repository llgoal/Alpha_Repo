# ScoreLens Piano

Take a photo of printed sheet music, read the notes, and play them back on a sampled grand piano. The scores are read on your own computer; images go nowhere else.

## Run

The scores are read on a computer of your own (see [The reader](#the-reader)), which also serves the page: open the link it prints and press **New score** (PNG, JPG or PDF, several at once for a score of several pages; a phone also offers its camera), drag images in, paste a screenshot, or try one of the two examples. `mobile.html` redirects to the same page.

Once a score is open, the bar at the bottom plays, pauses and stops it. The button on its left shows the tempo and its name (the word printed on the score, or the usual name of the speed once you change it), says when only one hand plays or expression is off, and opens the settings: tempo, hands, expression and clef. **New score**, now at the top, opens the next picture.

## What v1 reads

- One or more staves of printed (engraved) notation, one voice per staff.
- Piano music: a treble and a bass staff joined by a brace (or system barline) are read as right and left hand and played together, kept in step bar by bar. A setting plays both hands or one hand alone.
- Treble and bass clef (alto/tenor are detected but rarely tested); a setting overrides detection, for the page that is open.
- Key signatures, accidentals (sharp, flat, natural) with bar-long carry.
- Whole, half, quarter, eighth, sixteenth and thirty-second notes, single and double dots, beams and flags.
- Whole/half/quarter/eighth/sixteenth rests, barlines, simple chords on one stem.
- Scores of several pages: several photos, a PDF, a photo of an open book or a long screenshot (see [The reader](#the-reader)).
- Ledger lines above and below the staff, slightly rotated photos, uneven lighting, and phone photos of a book page whose lines bend toward the spine or the edge.
- Chords with heads stacked in thirds (e.g. G–B–D in the left hand), and chords with a second, whose two heads sit side by side on either side of the stem (e.g. B♭–C, or B♭–C–E).
- In a phone photo: a piano system whose brace or barline broke up is still paired by its clefs and spacing, and a key-signature flat whose thin stem broke off is still read.
- Repeat signs and endings: the music is played with its repeats (e.g. bars 1–12, then 5–10, then the second ending), with any number of endings (1. 2. 3., or "1.2." and "3.", "1.–3." and "4."). In a blurred photo, repeat dots that run into the thick barline are still found from the ink, and a first ending whose repeat sign can't be seen still sends playback back.
- A metronome mark such as "♩ = 89" above the first staff sets the playback tempo (a dotted or half note is converted to quarter beats). A tempo word does too: Italian (Adagio, Andante, Moderato, Allegretto, Allegro, Presto…, with molto, poco, con moto…) or English (Slowly, Moderately, Brightly…). Without either, playback starts at ♩ = 96; the tempo setting changes it.
- Expression marks, all played: see below.
- When one hand's notes in a bar do not add up (a missed note or a misread value), that hand is placed by where its notes stand on the page against the other hand, so the hands stay together.

Not yet: handwritten music. The time signature is detected but playback follows the written note values.

## Expression

| Marks | Read by | Played as |
| --- | --- | --- |
| Staccato dot, staccatissimo | `omr.js` (dot only), homr | half (a third) of the written length, stopped at once; not louder |
| Tenuto, staccato under a slur | `omr.js`, homr | full length; three quarters |
| Accent `>`, marcato `^`, sf, sfz, fz, fp | `omr.js`, homr | 3.5 to 6 dB louder on that note |
| ppp to fff | both, put together | −15 to +9 dB against mf; softer notes also sound darker |
| Crescendo and diminuendo hairpins | `omr.js` | grows or fades to the next dynamic, or by one step |
| cresc., decresc., dim. | OCR | the same, to the next mark or for four bars |
| "1st time f, 2nd time p" | OCR | each time through at its own loudness |
| Fermata, breath mark | `omr.js` (fermata), homr | the beat waits |
| rit., rall., accel., a tempo (poco, molto) | OCR | the beat slows down or speeds up and comes back |
| Slurs | homr | notes joined, the last one lifted |
| Grace notes, trill, mordent, turn, rolled chord | homr | played out |
| 8va, 8vb with its dashed line | OCR | an octave higher or lower |
| Play 3 times, 3x; D.C., D.S., al Fine, al Coda | OCR; segno and coda signs (`omr.js`) | the bars in that order; repeats are not taken again after a D.C. or D.S. |

Each bar also has its beats: strong, weak, medium, weak in 4/4, strong, weak, weak in 3/4, two groups in 6/8, with notes between the beats lightest. The Expression switch turns all of this off (every note alike). What was found is shown in purple on the page and between the notes.

Not yet: pedal marks, tremolo, and tempo words in the middle of a piece.

On 30 self-made piano pages in four music fonts with random marks, clean and as simulated phone photos. No hairpin or dynamic was found where none is printed:

| Marks (printed) | Clean | Photos |
| --- | --- | --- |
| Hairpins, `omr.js` (123) | 123 | 123 |
| Dynamics, `omr.js` (116) | 116 | 111 |
| Staccato, homr (278) | 274 | 265 |
| Accents, homr (162) | 162 | 159 |
| Tenuto, homr (137) | 133 | 137 |
| Marcato, homr (61) | 59 | 59 |

Of 14 pages with endings, "play 3 times", D.C. and D.S., all 14 are played in the right order, and 13 of their 14 photo copies (one segno touching the staff is missed; the app then says so).

Accuracy on the test set (rendered with Verovio in four music fonts), as the share of notes and rests read with the right pitch and length:

| Set | Symbols | Accuracy |
| --- | --- | --- |
| Single-line scores, clean | 566 | 99.3% |
| Single-line scores, blurred / noisy / rotated / photo-like | 915 | 98.8% |
| Piano (both hands), clean | 409 | 99.3% |
| Piano (both hands), blurred / noisy / rotated / photo-like | 925 | 97.0% |
| A user's piano screenshot (Twinkle with Alberti bass) and 4 degraded copies | 440 | 99.5% |
| A phone photo of a printed piano book page (curved page, 5 systems, slurs, fingerings, pencil marks) | 185 | 97.8% |
| A phone photo of a beginner piano page (Brother John, taken at an angle, shaded edge) | 40 | 97.5% |
| A phone photo of a waltz page in F (5 systems, page bent at the top, seconds in both hands, cropped by hand) | 170 | 95.9% |
| 12 waltz-style piano pages with seconds and thirds in both hands, eighth rests, flat and sharp keys | 1491 | 93.5% |
| The same 12 pages as simulated phone photos | 1491 | 96.1% |
| 60 beginner piano pieces in method-book style (public-domain Essen folk melodies with bass lines, chords, lyrics, fingering, slurs) | 3362 | 97.5% |
| The same 60 pieces as simulated phone photos (angle, page curl, uneven light, blur, JPEG) | 3362 | 88.8% |

On every piano test image the two staves were paired into the right systems.

## Files

- `index.html` – the app UI, drawing, and playback scheduling.
- `marks.js` – hairpins, dynamics letters, signs at the notes, segno and coda, found on the page `omr.js` has read.
- `order.js` – the order the bars are played in: repeats, endings, D.C. and D.S. (`ScoreOrder.arrange(result)` works from `result.bars`).
- `expression.js` – how it is played: `ScoreExpression.perform(result, { spb, expression })` returns every key struck with its time, length and loudness, and a clock between beats and seconds.
- `omr.js` – the recognizer. `OMR.recognize(rgbaOrGray, width, height, { clef })` returns staves (clef, key, lines, barlines) and events (`{ type: 'note', pitches, midi, name, beats, start, hand }` or `{ type: 'rest', beats, start, hand }`; `start` is in beats from the beginning, `starts` lists every start when repeats play it again, and `hand` is `'right'`, `'left'` or `null`), `systems` (which staves play together), `tempo` (`{ bpm }` when marked, else `null`) and `playOrder` (bar numbers in playing order), `bars` (length and what is printed at each) and `marks`. `OMR.combine(page, answer, f)` joins the page's reading with the AI reader's answer. Runs on the computer (`server/page_reader.py`), in the browser (joining the two answers) and in Node. `OMR.pack` and `OMR.unpack` carry a reading from one to the other.
- `player.js` – Web Audio piano: `PianoPlayer.unlock()` (call inside a tap), `load(midis)`, `playNote(midi, when, seconds, velocity, { damp, db })`, `stopAll()`.
- `piano-samples.js` – Salamander Grand Piano samples embedded as base64, so playback works offline and inside sandboxed previews.
- `demo.png`, `demo-piano.png` – the demo scores.

The page asks for its scripts up to four times when they get lost on the way, and again when a score is opened or Play is tapped. Browsers keep each script under its `?v=` address (the start of its SHA-1), so after changing one, put its new version in `index.html`; `tests/page.test.cjs` checks this.

## The reader

`server/` runs on a computer you keep on (e.g. a Mac mini). It serves the app and reads each score there (about 10–20 s a page), so a phone only shows and plays it:

- [homr](https://github.com/liebharc/homr), a deep-learning sheet music reader, gives the notes.
- `omr.js`, run in V8, reads the same picture at the same time for what homr does not report: the staves and bar lines, hairpins, segno and coda. If it fails, the notes are still played and the page says what is missing.
- RapidOCR reads the tempo and the words.

A score of several pages (12 at most) is played as one piece, with repeats and D.C. or D.S. across its pages. It can come as

- several photos chosen at once, put in the order of their file names, because a phone does not pass on the order they were chosen in,
- a PDF, or
- one picture: an open book with two pages side by side, or a long screenshot. `pages.py` finds the pages on it. homr itself fails on two pages side by side.

A page without music, such as a cover, is left out and named.

The app joins the three answers of every page, and the pages (`OMR.combinePages`). When the computer does not answer, the app says so and offers to try again. A phone that loses the connection while it waits asks again and gets the finished answer.

homr's own bars, repeats, endings and pickup are kept, with a misread note value put right where one hand's bar doesn't add up (`OMR.repairExternal`). Only when homr's hands drift into different bars of the page (`OMR.externalShifted`) are its notes put back on the staves and barlines `omr.js` found (`OMR.mergeExternal`), bar by bar, so a note or a bar homr drops can't shift one hand against the other. Where its notes line up with those of `omr.js`, they take its (more exact) places; a bar of homr's that doesn't add up takes the reading of `omr.js`, spelled with homr's clef and key.

Measured on the same pages (notes and rests right, both hands):

| Pages | `omr.js` | homr |
| --- | --- | --- |
| 20 clean practice pages | 98.7% | 98.7% |
| 20 simulated phone photos | 90.6% | 96.4% |
| Brother John phone photo | 97.5% | 100% |
| IMG7650 phone photo | 98.4% | 96.8% |

Install on a Mac (needs Python 3.11+, e.g. `brew install python@3.12`):

```
bash music-sheet-player/server/install-mac.sh
```

It installs homr into `~/.scorelens/venv`, starts the server on port 8765 at every login, (with `AUTO_UPDATE=1` in front, it also checks GitHub every 10 minutes for new commits of the checked-out branch, fast-forward only, restarting the server when its files changed; log in `~/.scorelens/update.log`), and prints the link to open (with `#key=…`) and an 8-digit PIN (`~/.scorelens/pin`; on first start it takes Frame Studio's PIN when that is installed, so one number opens both). A new phone or computer types the PIN once in the box the app shows; the server then keeps the key in an HttpOnly cookie for 400 days, which Safari does not clear when it clears a site's stored data after 7 days away. Ten wrong PINs from one address lock that address out for 15 minutes. The API refuses requests without the key. On the home network use `http://<mac-name>.local:8765/`. To reach it from anywhere, install Tailscale and run `tailscale funnel --bg 8765` (in the Mac App Store version the command is `/Applications/Tailscale.app/Contents/MacOS/Tailscale`).

- `server/server.py` – static files plus `POST /api/recognize` (image in, result JSON out, one answer for each page on it; spaces go out while it works, or a phone gives up after a minute), `POST /api/login` (PIN in, key out) and `GET /api/health`; one picture at a time.
- `server/pages.py` – finds the pages on a picture: the empty fold between two pages side by side, also when it leans, and the largest gap between two systems of a long picture.
- `server/page_reader.py` – runs `omr.js` on a picture in a process of its own, with [mini-racer](https://github.com/bpcreech/PyMiniRacer).
- `server/light.py` – evens out the light of a photo that is dark on one side before `omr.js` looks for the staves. An evenly lit page is not touched.
- `server/tempo_text.py` – the tempo words and metronome numbers above the first staff, read with RapidOCR (installed with homr; about 0.4 s a page).
- `server/score_text.py` – the words and numbers that change the playing (rit., D.C. al Fine, "1.2.", 8va and its line), picked from one OCR pass over the page (about 1 s).
- `server/musicxml_events.py` – homr's MusicXML to the app's result shape: hands, chords, ties, repeats and endings, signs, slurs, dynamics, grace notes, note positions on the image. Tests: `python3 -m unittest discover music-sheet-player/server/tests`.

homr is AGPL-3.0: fine for your own use; offering the server to the public means publishing its source.

## How recognition works

Normalize lighting and binarize; measure staff line thickness and spacing from run lengths; rescale so a staff space is about 20 px; deskew; find five-line staves in vertical strips (trying a few slopes in each, so curved lines of a photographed page are followed), link them across the page and trace each line; erase staff and ledger lines. Noteheads are found at the half-space positions where they can sit (solid cores for filled heads, enclosed holes for hollow ones), then stems, beams, flags, dots and accidentals are attached by measuring ink around each head. The header gives clef, key and time signature; rests are classified by shape. If the bars of a line do not add up, the page is read a second time with a slightly darker threshold (faint stems in a photo) and the reading whose bars add up better is kept. All thresholds are in staff spaces, so the scale of the image does not matter.

A small screenshot (a staff space under about 12 px) is enlarged and sharpened first, because its staff lines are pale grey and its strokes run together. If no staff is found, the staff space is measured again with more of the grey counted as ink. On 12 pages shrunk to a staff space of 9 px, 217 of 254 bars are then read as in the full-size page (125 without this); homr does better on such pictures.

## Tests

With Node.js 18 or later, from the repository root:

```sh
node --test music-sheet-player/tests/*.test.cjs
```

Each fixture in `tests/fixtures/` is a score image with its expected `midi:beats` sequence, and `tests/fixtures-piano/` holds piano scores with the notes of each hand; the tests need no packages.

## Credits

Piano samples: [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) by Alexander Holm, CC BY 3.0.
