# MuseScore plugins

Plugins for arranging barbershop and other vocal music in MuseScore Studio 4: copying rhythms
between parts, lyrics, selecting one voice, tempo, and staves for Cantai to sing.

| Folder | Name in MuseScore | What it does |
|---|---|---|
| `BarbershopFill` | [Make it homorhythmic](#make-it-homorhythmic) | Copies the Lead's rhythm to the other three parts |
| `CantAI_Staves` | [Build staves](#cantai-staves) and four more, under **CantAI** | Gives each barbershop part its own staff for Cantai to sing |
| `LyricsAboveStaff` | [Add Lyrics Above Staff](#add-lyrics-above-staff) | Ctrl+L, but above the staff |
| `LyricsHyphenation` | [Lyrics Hyphenation Check](#lyrics-hyphenation-check) | Finds words split at the wrong syllable and fixes them |
| `Selection` | [Select Voice 1, 2 and 3](#select-voice-1-2-and-3) | Narrows the selection to one voice |
| `TapRubato` | [Tap Rubato](#tap-rubato) | Tap the beat and playback follows your timing |

## Install

1. Download this repo (**Code > Download ZIP**) and unzip it.
2. Copy the folders you want into your MuseScore plugins folder. On Windows and macOS that's
   usually `Documents/MuseScore4/Plugins`. Copy whole folders, because most plugins need the other
   files in theirs.
3. Restart MuseScore, go to **Home > Plugins** and enable them.

They then show up in the **Plugins** menu. Give the ones you use most a keyboard shortcut: in
**Home > Plugins**, select the plugin and click **Edit shortcut**.

They don't work in MuseScore 3, and the CantAI plugins need MuseScore 4.7 or newer. Most of
them edit the open score, so try a new one on a copy first. The newest versions (CantAI 0.4.0, and
1.1 of three others) have only been tested outside MuseScore so far.

## Make it homorhythmic

I enter the melody first, and in barbershop the other parts mostly share its rhythm. This saves
typing that rhythm three more times.

It copies the Lead's rhythm into the other parts as placeholder notes, including rests, ties,
tuplets and beaming. Then switch to Re-pitch mode (Ctrl+Shift+I) and type just the note names.

- **Layout:** two staves. Tenor and Lead are voices 1 and 2 of the top staff, Bari and Bass are
  voices 1 and 2 of the bottom staff.
- **Where it works:** the selected measures, or the whole score if nothing is selected.
- **If the Lead is empty in a measure:** it uses the Bass, Tenor or Bari rhythm, in that order.
- **Left alone:** a part that already has notes there, and a tuplet inside a tuplet. A small window
  lists what it skipped.

One Ctrl+Z undoes it all. To change the placeholder notes, edit `PLACEHOLDERS` in `planner.js`.

## CantAI staves

[Cantai](https://cantai.app) is a separate product that sings your score in MuseScore. It doesn't
handle several voices on one staff well, and barbershop always has two. These plugins put each
voice on a staff of its own, keep those staves and your score matched in either direction, and show
or hide them. They need the same two-staff layout as above, on the top two staves of the score.

- **Build staves** adds a Tenor, Lead, Bari and Bass staff, fills in missing lyrics from the other
  parts, and hides the four staves. Run it again to rebuild them from your score. If you changed
  notes or lyrics on them, it asks first.
- **Update CantAI to match original** copies your note and lyric changes to the CantAI staves.
- **Update original to match CantAI** copies note changes back to the two barbershop staves.
- **Toggle CantAI Staves visibility** shows or hides the four staves.
- **Show last report** shows what the last build or update did.

Pick the Cantai voices in the Mixer yourself, and mute and unmute the staves there when you switch
between Cantai and regular sounds. To hear the hidden staves, go to **Preferences > Audio & MIDI**
and turn off **Toggle track mute by showing/hiding instruments** under **Mixer**.

Good to know:

- An update copies the measures you changed on the side you update from. Measures you changed only on
  the other side stay, and it names them.
- It leaves a measure alone and says why if both sides changed, if it can't tell which side did, if
  the copy would delete all its notes, or if it would remove grace notes, special noteheads,
  fingerings or similar markings. To go ahead anyway, run the same plugin again within 10 minutes.
- The first update of a score built with an older version asks this way wherever the two sides
  differ.
- Lyrics you edited on a CantAI staff stay.
- The original must stay on the top two staves. If you add a staff above them, updates stop and
  tell you.
- Undo takes several steps after a build or update.
- A tuplet inside a tuplet is skipped and listed in the report.

This isn't an official Cantai project.

## Add Lyrics Above Staff

In barbershop, Tenor and Bari words that differ from the Lead's go above the staff. This adds them
there directly.

Select a note or rest and run it, then type as you would after Ctrl+L. The lyrics that follow stay
above the staff too.

## Lyrics Hyphenation Check

I kept googling how to hyphenate words, so this checks them against a dictionary.

It steps through English words that aren't split where the dictionary splits them, like *fi-nish*
for *fin-ish*. For each one you can fix it, edit the suggestion, skip it or ignore that word. **Fix
all** corrects the rest at once. If only part of a syllable is bold or italic, fix that word by hand.

Fixes only move letters between syllables, so the notes under them don't change. Words sung with
fewer syllables (*won-derful*) pass if their breaks match the dictionary. Words sung with more
syllables, and words not in the list, are left alone.

## Select Voice 1, 2 and 3

MuseScore's selection filter takes me too long to set, and it stays on afterwards. This is one step.

Select some music, then run one to keep only that voice, with its lyrics, articulations and
dynamics.

## Tap Rubato

A rubato song sounds robotic at the written tempo, and adding every ritard, a tempo and tempo
marking by hand is tedious. This takes the timing from your tapping.

1. Select a range of measures and run it.
2. Tap every beat with the space bar or mouse, plus the downbeat right after the selection.
3. Click **Apply**.

It writes hidden tempo markings that follow your taps, then goes back to the original tempo after
the passage. Hidden tempo markings already in the selection are replaced. Visible ones stay, but
their playback speed changes. One Ctrl+Z undoes it all.

In the passage, **Apply** also turns off playback of fermatas and gradual tempo lines (*rit.*,
*accel.*), because they would play on top of your taps. They stay on the page. If a line runs past
the selection, it asks you to select all of it first. Before MuseScore 4.7 it can't see those lines,
so turn off their playback yourself.

## Tests

`node --test` (Node 22) runs the tests. They cover the shared code without MuseScore, on a
small stand-in for its score.

## Credits

The hyphenation check uses the Moby Hyphenator II word list by Grady Ward, which is in the public
domain ([Project Gutenberg 3204](https://www.gutenberg.org/ebooks/3204)).

## License

[MIT](LICENSE)
