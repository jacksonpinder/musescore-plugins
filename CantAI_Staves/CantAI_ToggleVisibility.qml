import QtQuick
import MuseScore 3.0
import "cantai.js" as Cantai

MuseScore {
    version: "0.3.5"
    title: "Toggle CantAI Staves visibility"
    description: "Shows the CantAI staves if they're hidden, or hides them if any are showing."
    categoryCode: "CantAI"
    requiresScore: true

    onRun: Cantai.run("toggle")

    RunReport {
        id: runReport
        title: parent.title
    }
}
