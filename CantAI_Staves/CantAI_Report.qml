import QtQuick
import QtQuick.Controls

import MuseScore 3.0

// Shows the report the last Build or Update run saved in the score.
MuseScore {
    id: root

    version: "0.4.0"
    title: "Show last report"
    description: "Shows the last report from the CantAI plugins for this score."
    categoryCode: "CantAI"
    pluginType: "dialog"
    requiresScore: true

    width: 700
    height: 600

    property string report: ""

    onRun: {
        var r = curScore.metaTag("cantaiReport");
        report = (r && r.length > 0) ? r
                 : "No CantAI report in this score yet. Run one of the CantAI plugins first.";
    }

    Item {
        anchors.fill: parent
        anchors.margins: 10

        Row {
            id: buttonRow
            anchors.bottom: parent.bottom
            anchors.right: parent.right
            spacing: 8
            Button {
                text: "Copy report"
                onClicked: { reportText.selectAll(); reportText.copy(); reportText.deselect(); }
            }
            Button {
                text: "Close"
                onClicked: root.quit()
            }
        }

        ScrollView {
            anchors.top: parent.top
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.bottom: buttonRow.top
            anchors.bottomMargin: 8

            TextArea {
                id: reportText
                readOnly: true
                selectByMouse: true
                wrapMode: TextEdit.Wrap
                font.family: "Consolas"
                color: "#111111"
                background: Rectangle { color: "#ffffff"; border.color: "#c8c8c8" }
                text: root.report
            }
        }
    }
}
