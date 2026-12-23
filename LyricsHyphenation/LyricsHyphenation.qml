//=============================================================================
//  Lyrics Hyphenation Check
//
//  Checks that multi-syllable English words in the lyrics are split where a
//  dictionary splits them ("fin-ish", not "fi-nish") and steps through the
//  ones that aren't, like a spell checker:
//    - jumps to each problem word and selects it ("3 of 12")
//    - Fix uses the text in "Change to" (the dictionary's split, which you
//      can edit first); Enter in that box = Fix
//    - Skip / Previous move between problems; Ignore word skips that word
//      everywhere until the dialog is closed; Fix all fixes every problem
//  A fix only moves syllable breaks, so notes and syllable counts never
//  change. Words sung with fewer syllables than the dictionary has are fine
//  as long as each break is a dictionary break ("won-derful"); words sung
//  with more syllables ("al-le-lu-i-a"), and words not in the word list,
//  are left alone.
//
//  Breaks come from the public-domain Moby Hyphenator II word list
//  (HyphenDict.js), plus rules for endings like -ing, -ed, -s, -ly.
//
//  Written against the MuseScore Studio 4.x plugin API (checked against the
//  4.6/4.7 source). Not for MuseScore 3.
//=============================================================================

import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import MuseScore 3.0
import Muse.UiComponents
import "Hyphenation.js" as Hyph

MuseScore {
    id: window
    title: "Lyrics Hyphenation Check"
    description: "Checks that lyric syllables are split where a dictionary splits the word, and steps through the ones that aren't."
    version: "1.0"
    categoryCode: "lyrics"
    requiresScore: true
    pluginType: "dialog"
    width: 560
    height: 300

    // MuseScore syllabic values
    readonly property int sylSingle: 0
    readonly property int sylBegin: 1
    readonly property int sylEnd: 2
    readonly property int sylMiddle: 3

    property var _problems: []
    property int _current: -1
    property var _ignored: ({})
    property var _range: null        // the range selected when the dialog opened
    property var _summary: null

    onRun: {
        var sel = curScore.selection;
        if (sel.isRange && sel.startSegment) {
            _range = {
                startTick: sel.startSegment.tick,
                endTick: sel.endSegment ? sel.endSegment.tick : Infinity,
                startStaff: sel.startStaff,
                endStaff: sel.endStaff
            };
            rangeOnly.checked = true;
        }
        Hyph.load();
        scan(null);
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 16
        spacing: 10

        RowLayout {
            spacing: 8
            StyledTextLabel {
                id: counter
                font.bold: true
                text: ""
            }
            StyledTextLabel {
                id: place
                Layout.fillWidth: true
                horizontalAlignment: Text.AlignLeft
                text: ""
            }
        }

        RowLayout {
            spacing: 8
            StyledTextLabel {
                text: qsTr("In the score")
                horizontalAlignment: Text.AlignLeft
                Layout.preferredWidth: 90
            }
            StyledTextLabel {
                id: found
                Layout.fillWidth: true
                horizontalAlignment: Text.AlignLeft
                font.bold: true
                text: ""
            }
        }

        RowLayout {
            spacing: 8
            StyledTextLabel {
                text: qsTr("Change to")
                horizontalAlignment: Text.AlignLeft
                Layout.preferredWidth: 90
            }
            TextInputField {
                id: changeField
                Layout.fillWidth: true
                currentText: ""
                onAccepted: {
                    fixCurrent();
                    Qt.callLater(function() { changeField.inputField.forceActiveFocus(); });   // the field drops focus on Enter
                }
            }
        }

        CheckBox {
            id: rangeOnly
            visible: _range !== null
            text: qsTr("Only the measures selected when this opened")
            onClicked: { checked = !checked; scan(null) }
        }

        StyledTextLabel {
            id: status
            Layout.fillWidth: true
            horizontalAlignment: Text.AlignLeft
            wrapMode: Text.WordWrap
            text: ""
        }

        Item { Layout.fillHeight: true }

        RowLayout {
            spacing: 8
            FlatButton {
                isNarrow: true
                text: qsTr("Previous")
                onClicked: step(-1)
            }
            FlatButton {
                isNarrow: true
                text: qsTr("Skip")
                toolTipTitle: qsTr("Leave this one and go to the next")
                onClicked: step(1)
            }
            FlatButton {
                isNarrow: true
                text: qsTr("Ignore word")
                toolTipTitle: qsTr("Skip this word everywhere until the dialog is closed")
                onClicked: ignoreCurrent()
            }
            FlatButton {
                isNarrow: true
                text: qsTr("Fix")
                toolTipTitle: qsTr("Use the text in Change to (Enter)")
                onClicked: fixCurrent()
            }
            FlatButton {
                isNarrow: true
                text: qsTr("Fix all")
                toolTipTitle: qsTr("Use the dictionary split for every problem")
                onClicked: fixAll()
            }
            Item { Layout.fillWidth: true }
            FlatButton {
                isNarrow: true
                text: qsTr("Close")
                accentButton: true
                onClicked: quit()
            }
        }
    }

    //-------------------------------------------------------------------------
    //  Lyrics as words
    //-------------------------------------------------------------------------

    function plainTextOf(ly) {
        if (ly.plainText !== undefined)
            return ly.plainText;
        return String(ly.text).replace(/<[^>]*>/g, "");
    }

    function escapeXml(s) {
        return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }

    function continuesWord(syllabic) {
        return syllabic === sylBegin || syllabic === sylMiddle;
    }

    // Syllables of every verse of every voice of the visible parts with
    // lyrics, one list per (track, verse), in score order.
    function buildLines() {
        var tracks = [];
        for (var p = 0; p < curScore.parts.length; ++p) {
            var part = curScore.parts[p];
            if (!part.show || part.lyricCount === 0)
                continue;
            for (var t = part.startTrack; t < part.endTrack; ++t)
                tracks.push({ track: t, partName: part.partName });
        }

        var byKey = {};
        var lines = [];
        for (var seg = curScore.firstSegment(); seg; seg = seg.next) {
            if (seg.segmentType !== Segment.ChordRest)
                continue;
            for (var i = 0; i < tracks.length; ++i) {
                var cr = seg.elementAt(tracks[i].track);
                if (!cr || !cr.lyrics)
                    continue;
                for (var l = 0; l < cr.lyrics.length; ++l) {
                    var ly = cr.lyrics[l];
                    var key = tracks[i].track + ":" + ly.verse;
                    var line = byKey[key];
                    if (!line) {
                        line = { track: tracks[i].track, verse: ly.verse, partName: tracks[i].partName, syls: [] };
                        byKey[key] = line;
                        lines.push(line);
                    }
                    line.syls.push({ el: ly, text: plainTextOf(ly), syllabic: ly.syllabic, tick: seg.tick });
                }
            }
        }
        return lines;
    }

    // Splits a line into words of two or more syllables. A word's leading
    // and trailing punctuation is kept apart from its letters; words with
    // anything else inside them (elisions, numbers, other alphabets) are
    // left out.
    function wordsOf(line) {
        var words = [];
        var k = 0;
        while (k < line.syls.length) {
            var first = k;
            while (k < line.syls.length - 1 && continuesWord(line.syls[k].syllabic))
                ++k;
            var last = k++;
            if (last === first)
                continue;

            var lead = line.syls[first].text.match(/^[^A-Za-z'’]*/)[0];
            var trail = line.syls[last].text.match(/[^A-Za-z'’]*$/)[0];
            var letters = "";
            var breaks = [];
            var ok = true;
            for (var s = first; s <= last && ok; ++s) {
                var core = line.syls[s].text;
                if (s === first)
                    core = core.slice(lead.length);
                if (s === last)
                    core = core.slice(0, core.length - trail.length);
                ok = /^[A-Za-z'’]+$/.test(core);
                if (s > first)
                    breaks.push(letters.length);
                letters += core;
            }
            if (ok)
                words.push({ line: line, first: first, last: last, word: letters, breaks: breaks,
                             lead: lead, trail: trail, tick: line.syls[first].tick });
        }
        return words;
    }

    function inRange(w) {
        if (!rangeOnly.checked || !_range)
            return true;
        var staff = Math.floor(w.line.track / 4);
        return w.tick >= _range.startTick && w.tick < _range.endTick
            && staff >= _range.startStaff && staff < _range.endStaff;   // endStaff is exclusive
    }

    function compareKeys(a, b) {
        return (a.tick - b.tick) || (a.line.track - b.line.track) || (a.line.verse - b.line.verse);
    }

    //-------------------------------------------------------------------------
    //  Checking
    //-------------------------------------------------------------------------

    // Re-reads the score and checks every word. The current problem becomes
    // the first one at or after `from` (a problem-like key).
    function scan(from) {
        var lines = buildLines();
        var problems = [];
        var summary = { checked: 0, unknown: [], extra: 0 };
        for (var n = 0; n < lines.length; ++n) {
            var words = wordsOf(lines[n]);
            for (var i = 0; i < words.length; ++i) {
                var w = words[i];
                if (!inRange(w) || _ignored[w.word.toLowerCase()])
                    continue;
                ++summary.checked;
                var r = Hyph.check(w.word, w.breaks);
                if (r.status === "wrong") {
                    w.suggestion = Hyph.hyphenate(w.word, r.suggestion);
                    w.from = r.from;
                    problems.push(w);
                } else if (r.status === "unknown") {
                    var lower = w.word.toLowerCase();
                    if (summary.unknown.indexOf(lower) < 0)
                        summary.unknown.push(lower);
                } else if (r.status === "extra") {
                    ++summary.extra;
                }
            }
        }
        problems.sort(compareKeys);
        _problems = problems;
        _summary = summary;

        _current = problems.length > 0 ? 0 : -1;
        if (from) {
            for (var j = 0; j < problems.length; ++j) {
                if (compareKeys(problems[j], from) >= 0) {
                    _current = j;
                    break;
                }
            }
        }
        showCurrent();
    }

    function summaryText() {
        var s = _summary;
        var text = qsTr("Checked %1 words.").arg(s.checked);
        if (s.extra > 0)
            text += " " + qsTr("Left alone %1 sung with more syllables than the dictionary gives.").arg(s.extra);
        if (s.unknown.length > 0) {
            var shown = s.unknown.slice(0, 8).join(", ");
            if (s.unknown.length > 8)
                shown += ", …";
            text += " " + qsTr("Not in the word list: %1").arg(shown);
        }
        return text;
    }

    function showCurrent() {
        if (_current < 0) {
            counter.text = qsTr("No problems found");
            place.text = "";
            found.text = "";
            changeField.inputField.text = "";
            status.text = summaryText();
            curScore.startCmd();
            curScore.selection.clear();
            curScore.endCmd();
            return;
        }
        var p = _problems[_current];
        counter.text = qsTr("%1 of %2").arg(_current + 1).arg(_problems.length);
        place.text = qsTr("%1, voice %2, verse %3").arg(p.line.partName).arg(p.line.track % 4 + 1).arg(p.line.verse + 1);
        found.text = Hyph.hyphenate(p.word, p.breaks);
        changeField.inputField.text = p.suggestion;
        status.text = p.from ? qsTr("Dictionary split worked out from \"%1\".").arg(p.from) : "";

        curScore.startCmd();
        curScore.selection.clear();
        for (var k = p.first; k <= p.last; ++k)
            curScore.selection.select(p.line.syls[k].el, true);
        curScore.endCmd();
        if (curScore.showElementInScore)
            curScore.showElementInScore(p.line.syls[p.first].el);
    }

    function step(by) {
        if (_problems.length === 0) {
            scan(null);
            return;
        }
        _current = (_current + by + _problems.length) % _problems.length;
        showCurrent();
    }

    function ignoreCurrent() {
        if (_current < 0)
            return;
        var p = _problems[_current];
        _ignored[p.word.toLowerCase()] = true;
        scan(p);
    }

    //-------------------------------------------------------------------------
    //  Fixing
    //-------------------------------------------------------------------------

    // Rewrites the word's syllables from "fin-ish"-style text, keeping its
    // punctuation and any formatting around each syllable. Call inside
    // startCmd/endCmd. Returns false if the text doesn't have one piece per
    // syllable.
    function applyFix(p, hyphenated) {
        var pieces = hyphenated.split("-");
        if (pieces.length !== p.last - p.first + 1)
            return false;
        for (var i = 0; i < pieces.length; ++i) {
            if (pieces[i] === "" || /\s/.test(pieces[i]))
                return false;
        }
        for (var k = p.first; k <= p.last; ++k) {
            var syl = p.line.syls[k];
            var text = pieces[k - p.first];
            if (k === p.first)
                text = p.lead + text;
            if (k === p.last)
                text += p.trail;
            if (text === syl.text)
                continue;
            var raw = String(syl.el.text);
            var open = raw.match(/^(?:<[^>]+>)*/)[0];
            var close = raw.slice(open.length).match(/(?:<\/[^>]+>)*$/)[0];
            syl.el.text = open + escapeXml(text) + close;
        }
        return true;
    }

    function fixCurrent() {
        if (_current < 0)
            return;
        var p = _problems[_current];
        var wanted = changeField.inputField.text.trim();
        curScore.startCmd();
        var ok = applyFix(p, wanted);
        curScore.endCmd();
        if (!ok) {
            status.text = qsTr("\"Change to\" needs one piece per note: %1 pieces split by \"-\", like %2.")
                .arg(p.last - p.first + 1).arg(p.suggestion);
            return;
        }
        scan(p);
    }

    function fixAll() {
        if (_problems.length === 0)
            return;
        var count = _problems.length;
        curScore.startCmd();
        for (var i = 0; i < _problems.length; ++i)
            applyFix(_problems[i], _problems[i].suggestion);
        curScore.endCmd();
        scan(null);
        status.text = qsTr("Fixed %1 words.").arg(count) + " " + summaryText();
    }
}
