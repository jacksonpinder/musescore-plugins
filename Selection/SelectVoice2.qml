//=============================================================================
//  Select Voice 2
//
//  Filters the current selection (range or list) down to everything in
//  voice 2: notes, rests, and attached items like articulations, lyrics and
//  dynamics. One-shot - unlike the selection filter panel it doesn't stay on.
//  Does nothing if nothing is selected.
//
//  Written against the MuseScore Studio 4.x plugin API. Not for MuseScore 3.
//=============================================================================

import QtQuick 2.0
import MuseScore 3.0
import "VoiceFilter.js" as VoiceFilter

MuseScore {
    title: "Select Voice 2"
    description: "Narrows the current selection to only the elements in voice 2."
    version: "1.0"
    categoryCode: "composing-arranging-tools"
    requiresScore: true

    onRun: VoiceFilter.selectVoice(curScore, Element, 1)
}
