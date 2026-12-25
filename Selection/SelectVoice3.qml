// Narrows the current selection to what's in voice 3. Unlike MuseScore's
// selection filter, it doesn't stay on.

import QtQuick 2.0
import MuseScore 3.0
import "VoiceFilter.js" as VoiceFilter

MuseScore {
    title: "Select Voice 3"
    description: "Narrows the current selection to only the elements in voice 3."
    version: "1.0"
    categoryCode: "composing-arranging-tools"
    requiresScore: true

    onRun: VoiceFilter.selectVoice(curScore, Element, 2)
}
