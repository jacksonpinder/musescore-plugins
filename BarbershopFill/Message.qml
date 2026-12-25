import QtQuick
import QtQuick.Controls
import QtQuick.Window

// A small window with a message and an OK button. The app's plugin list takes
// any .qml file that contains the app's name for a plugin, so keep that name
// out of this one.
Window {
    id: root

    property string heading: ""
    property var lines: []
    signal done

    function say(text, details) {
        heading = text;
        lines = details;
        show();
        raise();
        requestActivate();
    }

    width: 440
    height: content.implicitHeight + 32
    flags: Qt.Dialog | Qt.WindowStaysOnTopHint
    color: "#f4f4f4"
    onClosing: done()

    Column {
        id: content
        x: 16
        y: 16
        width: parent.width - 32
        spacing: 10

        Text {
            width: parent.width
            text: root.heading
            color: "#111111"
            font.pixelSize: 14
            font.bold: true
            wrapMode: Text.WordWrap
        }
        Repeater {
            model: root.lines
            delegate: Text {
                required property var modelData
                width: content.width
                text: modelData
                color: "#111111"
                font.pixelSize: 13
                wrapMode: Text.WordWrap
            }
        }
        Button {
            anchors.right: parent.right
            text: "OK"
            onClicked: root.close()
        }
    }
}
