import QtQuick
import QtQuick.Controls
import QtQuick.Window

// Shows what a run did: a small summary, and the full report from its Details
// link. The app's plugin list takes any .qml file that contains the app's name
// for a plugin, so keep that name out of this one.
Item {
    id: root

    property string title: ""
    property string report: ""
    property string toastTitle: ""
    property string toastBody: ""
    property var toastAttention: []
    property var toastProblems: []
    property string toastAccent: "#4caf50"
    property bool toastSticky: false

    function show(headline, notes, attention, problems, fullReport) {
        report = fullReport;
        toastTitle = headline;
        toastBody = notes.join("\n");
        toastAttention = toastItems(attention, 4);
        toastProblems = toastItems(problems, 3);
        toastAccent = problems.length > 0 ? "#e5534b" : (attention.length > 0 ? "#e8a33d" : "#4caf50");
        // Problems stay until closed; otherwise fade out (later if there's more to read).
        toastSticky = problems.length > 0;
        toastTimer.stop();
        toastFadeOut.stop();
        toast.opacity = 0;
        toast.show();
        toastFadeIn.restart();
        if (!toastSticky) {
            toastTimer.interval = attention.length > 0 ? 12000 : 6000;
            toastTimer.restart();
        }
    }

    // Toast rows: [{text, bullet}]; a bullet only when there are several.
    function toastItems(items, max) {
        var out = [];
        var shown = items.slice(0, max);
        for (var i = 0; i < shown.length; i++) {
            out.push({ text: shown[i], bullet: items.length > 1 });
        }
        if (items.length > shown.length) {
            out.push({ text: "and " + (items.length - shown.length) + " more (see Details)", bullet: false });
        }
        return out;
    }

    function toastHovered(on) {
        if (on) {
            toastTimer.stop();
            toastFadeOut.stop();
            toast.opacity = 1;
        } else if (!toastSticky && toast.visible) {
            toastTimer.interval = 3000;
            toastTimer.restart();
        }
    }
    function hideToast() {
        toastTimer.stop();
        toastFadeOut.stop();
        toast.hide();
    }
    function openDetails() {
        hideToast();
        reportWindow.show();
        reportWindow.raise();
        reportWindow.requestActivate();
    }

    // Small summary that fades out by itself (stays if something failed).
    // Hovering keeps it open. Never takes keyboard focus from the score.
    Window {
        id: toast
        flags: Qt.Tool | Qt.FramelessWindowHint | Qt.WindowStaysOnTopHint | Qt.WindowDoesNotAcceptFocus
        width: 440
        height: toastContent.implicitHeight + 30
        x: Screen.width > 0 ? Screen.virtualX + Math.round((Screen.width - width) / 2) : 200
        y: Screen.height > 0 ? Screen.virtualY + Screen.height - height - 110 : 200
        visible: false
        color: "#2b2d31"

        Item {
            anchors.fill: parent

            HoverHandler {
                onHoveredChanged: root.toastHovered(hovered)
            }

            Rectangle {
                anchors.fill: parent
                color: "transparent"
                border.color: "#4b4f57"
                border.width: 1
            }
            Rectangle {
                anchors.top: parent.top
                anchors.bottom: parent.bottom
                anchors.left: parent.left
                width: 5
                color: root.toastAccent
            }

            Column {
                id: toastContent
                x: 20
                y: 14
                width: parent.width - 36
                spacing: 7

                Item {
                    width: parent.width
                    height: Math.max(toastHead.implicitHeight, 22)
                    Text {
                        id: toastHead
                        anchors.left: parent.left
                        anchors.right: toastClose.left
                        anchors.rightMargin: 10
                        text: root.toastTitle
                        color: "#ffffff"
                        font.pixelSize: 15
                        font.bold: true
                        wrapMode: Text.WordWrap
                    }
                    Text {
                        id: toastClose
                        anchors.right: parent.right
                        anchors.top: parent.top
                        text: "✕"
                        color: closeArea.containsMouse ? "#ffffff" : "#a0a4ab"
                        font.pixelSize: 14
                        MouseArea {
                            id: closeArea
                            anchors.fill: parent
                            anchors.margins: -8
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            onClicked: root.hideToast()
                        }
                    }
                }
                Text {
                    visible: text.length > 0
                    width: parent.width
                    text: root.toastBody
                    color: "#e4e6ea"
                    font.pixelSize: 13
                    wrapMode: Text.WordWrap
                }
                Repeater {
                    model: root.toastAttention
                    delegate: Item {
                        required property var modelData
                        width: toastContent.width
                        height: itemText.implicitHeight
                        Text {
                            visible: modelData.bullet
                            text: "\u2022"
                            color: "#f2c46d"
                            font.pixelSize: 13
                        }
                        Text {
                            id: itemText
                            x: modelData.bullet ? 13 : 0
                            width: parent.width - x
                            text: modelData.text
                            color: "#f2c46d"
                            font.pixelSize: 13
                            wrapMode: Text.WordWrap
                        }
                    }
                }
                Repeater {
                    model: root.toastProblems
                    delegate: Item {
                        required property var modelData
                        width: toastContent.width
                        height: itemText.implicitHeight
                        Text {
                            visible: modelData.bullet
                            text: "\u2022"
                            color: "#ff9b93"
                            font.pixelSize: 13
                        }
                        Text {
                            id: itemText
                            x: modelData.bullet ? 13 : 0
                            width: parent.width - x
                            text: modelData.text
                            color: "#ff9b93"
                            font.pixelSize: 13
                            wrapMode: Text.WordWrap
                        }
                    }
                }
                Text {
                    text: "Details"
                    color: detailsArea.containsMouse ? "#b8d3ff" : "#8ab4f8"
                    font.pixelSize: 13
                    font.underline: detailsArea.containsMouse
                    MouseArea {
                        id: detailsArea
                        anchors.fill: parent
                        anchors.margins: -4
                        hoverEnabled: true
                        cursorShape: Qt.PointingHandCursor
                        onClicked: root.openDetails()
                    }
                }
            }
        }

        NumberAnimation {
            id: toastFadeIn
            target: toast
            property: "opacity"
            from: 0
            to: 1
            duration: 180
        }
        NumberAnimation {
            id: toastFadeOut
            target: toast
            property: "opacity"
            to: 0
            duration: 900
            easing.type: Easing.InQuad
            onFinished: toast.hide()
        }
        Timer {
            id: toastTimer
            interval: 6000
            repeat: false
            onTriggered: toastFadeOut.restart()
        }
    }

    // The whole log, opened from Details.
    Window {
        id: reportWindow
        title: root.title + ": details"
        width: 720
        height: 620
        visible: false
        color: "#f4f4f4"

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
                    onClicked: reportWindow.close()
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
}
