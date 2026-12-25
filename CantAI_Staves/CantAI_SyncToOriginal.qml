import QtQuick
import MuseScore 3.0
import "cantai.js" as Cantai

MuseScore {
    version: "0.4.0"
    title: "Update original to match CantAI"
    description: "Copies note changes made on the CantAI staves back into the two barbershop staves (notes, rhythms, ties, slurs; no lyrics or markings)."
    categoryCode: "CantAI"
    requiresScore: true

    onRun: Cantai.run("toOriginal")

    RunReport {
        id: runReport
        title: parent.title
    }
}
