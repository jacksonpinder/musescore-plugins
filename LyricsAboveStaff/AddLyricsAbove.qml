//=============================================================================
//  Add Lyrics Above Staff
//
//  Works like Add > Text > Lyrics (Ctrl+L / Cmd+L), but the new syllable is
//  placed ABOVE the staff and opens in edit mode.
//
//  Once you're typing, Space, Hyphen, Underscore and Enter behave as normal
//  and keep the syllables above the staff: MuseScore copies the placement of
//  the lyric you're editing onto the next one it creates.
//
//  Selection: a note, rest, chord, or an existing lyric (adds a new verse
//  above the staff on that note, like Ctrl+L on a lyric adds a new verse).
//
//  Written against the MuseScore Studio 4.x plugin API (checked against the
//  4.7.5 source). Not for MuseScore 3.
//=============================================================================

import QtQuick 2.0
import MuseScore 3.0

MuseScore {
    title: "Add Lyrics Above Staff"
    description: "Adds a lyric above the staff on the selected note or rest and starts editing it, like Ctrl+L."
    version: "1.0"
    categoryCode: "lyrics"
    requiresScore: true

    // Returns the ChordRest the new lyric should attach to, or null.
    function targetChordRest(el) {
        if (!el)
            return null;

        var cr = null;
        switch (el.type) {
        case Element.NOTE:
            cr = el.parent;                 // Chord
            break;
        case Element.CHORD:
        case Element.REST:
            cr = el;
            break;
        case Element.LYRICS:
            cr = el.parent;                 // Chord or Rest
            break;
        default:
            return null;
        }

        // Grace notes: attach to the main chord, same as Ctrl+L
        while (cr && cr.type === Element.CHORD && cr.parent && cr.parent.type === Element.CHORD)
            cr = cr.parent;

        if (!cr || (cr.type !== Element.CHORD && cr.type !== Element.REST))
            return null;
        return cr;
    }

    // Lowest verse number not already used by an above-staff lyric on this note.
    function nextAboveVerse(cr) {
        var used = {};
        var lyrics = cr.lyrics;
        for (var i = 0; i < lyrics.length; ++i) {
            if (lyrics[i].placement === Placement.ABOVE)
                used[lyrics[i].verse] = true;
        }
        var v = 0;
        while (used[v])
            ++v;
        return v;
    }

    onRun: {
        var sel = curScore.selection.elements;
        var cr = null;
        for (var i = 0; i < sel.length && !cr; ++i)
            cr = targetChordRest(sel[i]);

        if (!cr) {
            console.log("Add Lyrics Above Staff: select a note or rest first.");
            quit();
            return;
        }

        var segment = cr.parent;
        var cursor = curScore.newCursor();
        cursor.track = cr.track;
        cursor.rewindToTick(segment.tick);
        if (!cursor.segment || cursor.tick !== segment.tick) {
            console.log("Add Lyrics Above Staff: could not locate the selected note.");
            quit();
            return;
        }

        var lyric = newElement(Element.LYRICS);
        lyric.verse = nextAboveVerse(cr);
        lyric.placement = Placement.ABOVE;   // stored as an explicit (unstyled) value

        curScore.startCmd();
        cursor.add(lyric);
        curScore.selection.select(lyric, false);
        curScore.endCmd();

        // Open the new lyric for typing once the plugin call has returned and
        // focus is back on the score. An empty lyric is removed automatically
        // if you press Esc without typing, same as Ctrl+L.
        Qt.callLater(function() {
            cmd("edit-text");
            quit();
        });
    }
}
