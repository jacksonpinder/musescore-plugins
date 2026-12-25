import QtQuick 2.15
import QtQuick.Controls 2.15
import QtQuick.Layouts 1.15
import MuseScore 3.0
import "tempo.js" as Tempo

// Select a range of measures, tap every beat (plus the downbeat right after
// the selection), and the plugin writes hidden tempo markings so playback
// follows your taps. One Ctrl+Z undoes the whole thing.

MuseScore {
    id: root
    version: "1.0"
    title: "Tap Rubato"
    description: "Tap every beat of a selected passage. Writes hidden tempo markings so playback follows your taps."
    categoryCode: "playback"
    pluginType: "dialog"
    requiresScore: true
    width: 460
    height: 380

    property var beats: []          // [{tick, label}] ; last entry is the downbeat after the selection
    property var taps: []           // ms timestamps, one per beat entry
    property var startSeg: null
    property int startTick: 0
    property int endTick: 0
    property bool ready: false
    property string info: ""
    property string nextText: ""

    onRun: setup()

    function crTrackAt(seg) {
        for (var tr = 0; tr < curScore.ntracks; tr++) {
            var e = seg.elementAt(tr);
            if (e && (e.type === Element.CHORD || e.type === Element.REST))
                return tr;
        }
        return -1;
    }

    function tempoTextIn(seg) {
        var a = seg.annotations;
        if (!a) return null;
        for (var i = 0; i < a.length; i++)
            if (a[i].type === Element.TEMPO_TEXT) return a[i];
        return null;
    }

    // Tempo (quarter notes per second) in effect at tick, from the score as it
    // is now and leaving out rit. and accel. lines.
    function tempoAt(tick) {
        var tempo = 2.0; // MuseScore default, 120 bpm
        for (var s = curScore.firstMeasure.firstSegment; s && s.tick <= tick; s = s.next) {
            var t = tempoTextIn(s);
            if (t) tempo = Tempo.takesEarlierTempo(t) ? playbackTempo(s, tempo) : t.tempo;
        }
        return tempo;
    }

    // The tempo MuseScore plays at a segment, without the slowing of a fermata.
    function playbackTempo(seg, otherwise) {
        var track = crTrackAt(seg);
        if (track < 0) return otherwise;
        var c = curScore.newCursor();
        c.track = track;
        c.rewindToTick(seg.tick);
        var slowing = 1;
        fermatasIn(seg).forEach(function (f) { slowing = Math.max(slowing, f.timeStretch); });
        return c.tempo * slowing;
    }

    function fermatasIn(seg) {
        var out = [];
        var a = seg.annotations;
        for (var i = 0; a && i < a.length; i++)
            if (a[i].type === Element.FERMATA && a[i].play) out.push(a[i]);
        return out;
    }

    function fermatasInPassage() {
        var out = [];
        for (var s = startSeg; s && s.tick < endTick; s = s.next) out = out.concat(fermatasIn(s));
        return out;
    }

    // "Tempo I" marks after the passage that would change because the score's
    // first tempo mark is about to be one of the taps.
    function laterFirstTempoMarks() {
        var out = [];
        for (var s = curScore.firstMeasure.firstSegment; s; s = s.next) {
            var t = tempoTextIn(s);
            if (t && s.tick < startTick) return [];
            if (t && s.tick > endTick && Tempo.takesFirstTempo(t)) out.push({ seg: s, tempo: playbackTempo(s, t.tempo) });
        }
        return out;
    }

    function linesInPassage() {
        return Tempo.playingLines(curScore.spanners || [], Element.GRADUAL_TEMPO_CHANGE, startTick, endTick);
    }

    // Beat length in ticks for a measure. choice: 0 auto, 1 quarter, 2 eighth, 3 dotted quarter, 4 half
    function beatLen(m, choice) {
        var num = m.timesigNominal.numerator, den = m.timesigNominal.denominator;
        var q = division;
        if (choice === 1) return q;
        if (choice === 2) return q / 2;
        if (choice === 3) return q * 3 / 2;
        if (choice === 4) return q * 2;
        var unit = 4 * q / den;
        if (den >= 8 && num % 3 === 0 && num > 3) return unit * 3; // compound meter: dotted beat
        return unit;
    }

    function setup() {
        taps = [];
        ready = false;
        var sel = curScore.selection;
        if (!sel || !sel.isRange || !sel.startSegment) {
            beats = [];
            info = "Select a range of measures first (click the first bar, Shift+click the last), then run Tap Rubato again.";
            nextText = "";
            return;
        }
        startSeg = sel.startSegment;
        startTick = sel.startSegment.tick;
        endTick = sel.endSegment ? sel.endSegment.tick : curScore.lastMeasure.lastSegment.tick;
        var atScoreEnd = !sel.endSegment;

        var choice = unitBox.currentIndex;
        var list = [];
        var bar = 0;       // bar index within the selection
        var first = true;  // first measure of the score (pickup handling)
        for (var m = curScore.firstMeasure; m; m = m.nextMeasure) {
            var ms = m.firstSegment.tick, me = m.lastSegment.tick;
            var isFirst = first;
            first = false;
            if (me <= startTick) continue;
            if (ms >= endTick) break;
            bar++;
            var len = beatLen(m, choice);
            var nominal = 4 * division * m.timesigNominal.numerator / m.timesigNominal.denominator;
            var ticks = [];
            if (isFirst && me - ms < nominal) {
                // pickup bar: align beats to the end of the bar
                ticks.push(ms);
                for (var t = me - len; t > ms; t -= len) ticks.push(Math.round(t));
                ticks.sort(function (x, y) { return x - y; });
            } else {
                for (var t2 = ms; t2 < me; t2 += len) ticks.push(Math.round(t2));
            }
            for (var i = 0; i < ticks.length; i++) {
                if (ticks[i] >= startTick && ticks[i] < endTick)
                    list.push({ tick: ticks[i], label: "bar " + bar + " of " + "~BARS~" + ", beat " + (i + 1) });
            }
        }
        if (list.length === 0 || list[0].tick !== startTick)
            list.unshift({ tick: startTick, label: "start of the selection" });
        for (var k = 0; k < list.length; k++) list[k].label = list[k].label.replace("~BARS~", bar);
        list.push({ tick: endTick, label: atScoreEnd ? "end of the last bar" : "downbeat right after the selection" });

        if (linesInPassage().across.length > 0) {
            beats = [];
            info = "A rit. or accel. line runs past this selection. Select all the measures it covers, or turn off its playback, then run Tap Rubato again.";
            nextText = "";
            return;
        }

        beats = list;
        ready = true;
        info = bar + " bar" + (bar === 1 ? "" : "s") + ", " + (list.length - 1) + " beats. Tap " + list.length +
               " times: every beat, then the downbeat right after the selection.";
        if (linesInPassage().inside.length + fermatasInPassage().length > 0)
            info += " Apply turns off playback of the rit. and accel. lines and fermatas here, because your taps set the timing.";
        updateNext();
        pad.forceActiveFocus();
    }

    function tap() {
        if (!ready || taps.length >= beats.length) return;
        var arr = taps.slice();
        arr.push(Date.now());
        taps = arr;
        pad.flashOn = true;
        flashTimer.restart();
        updateNext();
    }

    function restart() {
        taps = [];
        updateNext();
        pad.forceActiveFocus();
    }

    function updateNext() {
        if (!ready) { nextText = ""; return; }
        if (taps.length < beats.length) {
            nextText = "Tap " + (taps.length + 1) + " of " + beats.length + ": " + beats[taps.length].label;
            return;
        }
        var lo = 1e9, hi = 0;
        for (var i = 0; i < taps.length - 1; i++) {
            var bpm = 60000 / Math.max(1, taps[i + 1] - taps[i]);
            lo = Math.min(lo, bpm); hi = Math.max(hi, bpm);
        }
        nextText = "Got it. Beat tempo ranged " + Math.round(lo) + " to " + Math.round(hi) + " bpm. Apply, or Restart to try again.";
    }

    // Real time (ms) at a tick, linear between tapped beats.
    function timeAt(tick) {
        var n = beats.length;
        for (var i = 0; i < n - 1; i++) {
            var a = beats[i].tick, b = beats[i + 1].tick;
            if (tick >= a && tick <= b)
                return taps[i] + (tick - a) / (b - a) * (taps[i + 1] - taps[i]);
        }
        return taps[n - 1];
    }

    function writeTempo(seg, tempo) {
        var existing = tempoTextIn(seg);
        if (existing) {           // keep visible markings, just retime them
            existing.followText = false;
            existing.tempo = tempo;
            return;
        }
        var c = curScore.newCursor();
        c.track = crTrackAt(seg);
        c.rewindToTick(seg.tick);
        var t = newElement(Element.TEMPO_TEXT);
        t.text = "<sym>metNoteQuarterUp</sym> = " + Math.round(tempo * 60);
        c.add(t);
        t.visible = false;
        t.followText = false;
        t.tempo = tempo;
    }

    function apply() {
        if (!ready || taps.length < beats.length) return;

        // Every chord/rest position in the selection (any staff), plus the first one after it.
        var segs = [];
        var endSeg = null;
        for (var s = startSeg; s; s = s.next) {
            if (s.tick > endTick) break;
            if (crTrackAt(s) < 0) continue;
            if (s.tick < endTick) segs.push(s);
            else if (!endSeg) endSeg = s;
        }
        if (segs.length === 0) return;

        // Read the tempo the score had after the passage before changing anything.
        var lines = linesInPassage().inside;
        var endTempo = tempoAt(endTick);
        if (endSeg && lines.length === 0) endTempo = playbackTempo(endSeg, endTempo);
        var endHadTempo = endSeg ? (tempoTextIn(endSeg) !== null) : true;

        var points = [];
        for (var p = 0; p < segs.length; p++) points.push(segs[p].tick);
        points.push(endTick);

        var endMark = endSeg ? tempoTextIn(endSeg) : null;
        var later = laterFirstTempoMarks();

        curScore.startCmd();

        // These would play on top of the taps. They stay in the score.
        lines.concat(fermatasInPassage()).forEach(function (mark) { mark.play = false; });

        // Clear hidden tempo markings already in the range (earlier runs, TempoChanges, etc.).
        for (var i = 0; i < segs.length; i++) {
            var old = tempoTextIn(segs[i]);
            if (old && !old.visible) removeElement(old);
        }

        var prevBpm = -1;
        for (var j = 0; j < segs.length; j++) {
            var dt = (timeAt(points[j + 1]) - timeAt(points[j])) / 1000;
            if (dt <= 0) continue;
            var tempo = ((points[j + 1] - points[j]) / division) / dt; // quarters per second
            var bpm = tempo * 60;
            if (j === 0 || tempoTextIn(segs[j]) || Math.abs(bpm - prevBpm) > 0.05) {
                writeTempo(segs[j], tempo);
                prevBpm = bpm;
            }
        }

        // Put the original tempo back after the passage.
        if (endSeg && (!endHadTempo || Tempo.takesEarlierTempo(endMark))) writeTempo(endSeg, endTempo);
        later.forEach(function (mark) { writeTempo(mark.seg, mark.tempo); });

        curScore.endCmd();
        quit();
    }

    Rectangle {
        anchors.fill: parent
        color: "#f5f5f5"

        ColumnLayout {
            anchors.fill: parent
            anchors.margins: 14
            spacing: 10

            RowLayout {
                Layout.fillWidth: true
                Text { text: "Beat unit:"; color: "#222"; font.pixelSize: 13 }
                ComboBox {
                    id: unitBox
                    Layout.fillWidth: true
                    focusPolicy: Qt.NoFocus
                    model: ["Auto (from time signature)", "Quarter", "Eighth", "Dotted quarter", "Half"]
                    onActivated: root.setup()
                }
            }

            Text {
                Layout.fillWidth: true
                text: root.info
                color: "#222"
                font.pixelSize: 13
                wrapMode: Text.WordWrap
            }

            Rectangle {
                id: pad
                Layout.fillWidth: true
                Layout.fillHeight: true
                radius: 8
                focus: true
                property bool flashOn: false
                color: flashOn ? "#2e7d32" : (root.ready ? "#1565c0" : "#9e9e9e")

                Text {
                    anchors.centerIn: parent
                    horizontalAlignment: Text.AlignHCenter
                    color: "white"
                    font.pixelSize: 22
                    font.bold: true
                    text: (root.ready && root.taps.length >= root.beats.length) ? "Done" : "TAP\n(space bar or click)"
                }

                MouseArea {
                    anchors.fill: parent
                    onPressed: { pad.forceActiveFocus(); root.tap(); }
                }

                // Keep MuseScore's own Space shortcut (play/pause) from firing while tapping.
                Keys.onShortcutOverride: function (event) {
                    if (event.key === Qt.Key_Space) event.accepted = true;
                }
                Keys.onPressed: function (event) {
                    if (event.key === Qt.Key_Space) {
                        if (!event.isAutoRepeat) root.tap();
                        event.accepted = true;
                    }
                }

                Timer { id: flashTimer; interval: 70; onTriggered: pad.flashOn = false }
            }

            Text {
                Layout.fillWidth: true
                text: root.nextText
                color: "#222"
                font.pixelSize: 13
                font.bold: true
                wrapMode: Text.WordWrap
            }

            RowLayout {
                Layout.fillWidth: true
                spacing: 8
                Button { text: "Restart"; focusPolicy: Qt.NoFocus; enabled: root.ready; onClicked: root.restart() }
                Item { Layout.fillWidth: true }
                Button { text: "Cancel"; focusPolicy: Qt.NoFocus; onClicked: root.quit() }
                Button {
                    text: "Apply"
                    focusPolicy: Qt.NoFocus
                    enabled: root.ready && root.taps.length === root.beats.length
                    onClicked: root.apply()
                }
            }
        }
    }
}
