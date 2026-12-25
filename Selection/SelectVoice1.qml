// Narrows the current selection to what's in voice 1. Unlike MuseScore's
// selection filter, it doesn't stay on.

import QtQuick 2.0
import MuseScore 3.0
import "VoiceFilter.js" as VoiceFilter

MuseScore {
    title: "Select Voice 1"
    description: "Narrows the current selection to only the elements in voice 1."
    version: "1.0"
    categoryCode: "composing-arranging-tools"
    requiresScore: true

    onRun: VoiceFilter.selectVoice(curScore, Element, 0)
}
