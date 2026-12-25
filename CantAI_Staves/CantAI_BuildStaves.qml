import QtQuick
import MuseScore 3.0
import "cantai.js" as Cantai

MuseScore {
    version: "0.3.5"
    title: "Build staves"
    description: "Adds (or rebuilds) the CantAI Tenor/Lead/Bari/Bass staves from the two barbershop staves, fills in lyrics, and hides them."
    categoryCode: "CantAI"
    requiresScore: true

    onRun: Cantai.run("build")

    RunReport {
        id: runReport
        title: parent.title
    }
}
