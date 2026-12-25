import QtQuick
import MuseScore 3.0
import "cantai.js" as Cantai

MuseScore {
    version: "0.3.5"
    title: "Update CantAI to match original"
    description: "Copies note changes made in the two barbershop staves to the CantAI staves, and refreshes CantAI lyrics without undoing lyrics you edited on the CantAI staves."
    categoryCode: "CantAI"
    requiresScore: true

    onRun: Cantai.run("toCantai")

    RunReport {
        id: runReport
        title: parent.title
    }
}
