# MuseScore plugins

Five plugins I use for arranging and lyrics in MuseScore Studio 4. They don't work in MuseScore 3.

| Folder | Name in MuseScore | What it does |
|---|---|---|
| `BarbershopFill` | Make it homorhythmic | Copies the Lead's rhythm to the other three parts |
| `LyricsAboveStaff` | Add Lyrics Above Staff | Ctrl+L, but above the staff |
| `LyricsHyphenation` | Lyrics Hyphenation Check | Finds words split at the wrong syllable |
| `Selection` | Select Voice 1, 2 and 3 | Narrows the selection to one voice |
| `TapRubato` | Tap Rubato | Tap the beat and playback follows your timing |

## Install

1. Download this repo (**Code > Download ZIP**) and unzip it.
2. Copy the folders you want into your MuseScore plugins folder. On Windows that's usually
   `Documents\MuseScore4\Plugins`. Copy whole folders, because some plugins need the other files
   in theirs.
3. Restart MuseScore, go to **Home > Plugins** and turn them on.

They then show up in the **Plugins** menu.

## Make it homorhythmic

For barbershop on two staves: Tenor and Lead are voices 1 and 2 of the top staff, Bari and Bass are
voices 1 and 2 of the bottom staff.

It copies the Lead's rhythm into the other parts as placeholder notes, including rests, ties,
tuplets and beaming. You then type the real pitches in Re-pitch mode (Ctrl+Shift+I). If the Lead is
empty in a measure, it uses the Bass, Tenor or Bari rhythm, in that order.

It works on the selected measures, or the whole score if nothing is selected. A part that already
has notes there is left alone. Nested tuplets aren't copied.

To change the placeholder notes, edit `PLACEHOLDERS` in `planner.js`.

## Add Lyrics Above Staff

Select a note or rest and run it, then type as you would after Ctrl+L. The lyrics that follow stay
above the staff too. It's worth giving this one a keyboard shortcut.

## Lyrics Hyphenation Check

Steps through English words that aren't split where the dictionary splits them, like *fi-nish*
for *fin-ish*. For each one you can fix it, edit the suggestion, skip it or ignore that word. **Fix
all** does the rest at once.

Fixes only move letters between syllables, so the notes under them don't change. Words sung with
fewer syllables (*won-derful*) pass if their breaks match the dictionary. Words sung with more
syllables, and words not in the list, are left alone.

## Select Voice 1, 2 and 3

Select some music, then run one to keep only that voice, with its lyrics, articulations and
dynamics. Unlike MuseScore's selection filter, it doesn't stay on afterwards.

## Tap Rubato

1. Select a range of measures and run it.
2. Tap every beat with the space bar or mouse, plus the downbeat right after the selection.
3. Click **Apply**.

It writes hidden tempo markings that follow your taps, then goes back to the original tempo after
the passage. Hidden tempo markings already in the selection are replaced. Visible ones stay, but
their playback speed changes. One Ctrl+Z undoes it all.

## Credits

The hyphenation check uses the Moby Hyphenator II word list by Grady Ward, which is in the public
domain ([Project Gutenberg 3204](https://www.gutenberg.org/ebooks/3204)).

## License

[MIT](LICENSE)
