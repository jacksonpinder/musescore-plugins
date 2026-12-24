//=============================================================================
//  Update CantAI to match original
//  CantAI Staves 0.3.5. Four of these plugins share one core; keep it the
//  same in all of them.
//
//  Staff 1 voice 1 = Tenor, staff 1 voice 2 = Lead,
//  staff 2 voice 1 = Bari,  staff 2 voice 2 = Bass.
//
//  No dialog while it works: in MuseScore 4.x, cmd("paste"), cmd("tie")
//  etc. are ignored while a plugin dialog has focus
//  (github.com/musescore/MuseScore/issues/24673). The report opens in its
//  own window afterwards and is saved in the score (metaTag cantaiReport).
//  Needs MuseScore 4.7+.
//=============================================================================

import QtQuick
import QtQuick.Controls
import QtQuick.Window

import MuseScore 3.0

MuseScore {
    id: root

    version: "0.3.5"
    title: "Update CantAI to match original"
    description: "Copies note changes made in the two barbershop staves to the CantAI staves, and refreshes CantAI lyrics without undoing lyrics you edited on the CantAI staves."
    categoryCode: "CantAI"
    requiresScore: true

    // =================================================================
    //  Shared core (the same in Build, Toggle and the two Update plugins)
    // =================================================================

    // ---------------------------------------------------------------- config
    readonly property var roles:     ["Tenor", "Lead", "Bari", "Bass"]
    readonly property var abbrevs:   ["cT", "cL", "cBa", "cBs"]
    readonly property var srcStaff:  [0, 0, 1, 1]
    readonly property var srcVoice:  [0, 1, 0, 1]
    readonly property var instrIds:  ["tenor", "tenor", "baritone", "bass"]
    // Lyric fallback order per role (Lead never borrows; it's the melody).
    // Indexes into roles[].
    readonly property var chains:    [[1, 2, 3], [], [1, 0, 3], [2, 1, 0]]
    // Order roles are resolved in. Later roles can borrow lyrics that
    // earlier roles received.
    readonly property var resolveOrder: [1, 0, 2, 3]
    readonly property string namePrefix: "CantAI"
    readonly property string metaTagName: "cantaiStaves"
    readonly property string reportTagName: "cantaiReport"
    readonly property string syncTagName: "cantaiSync"

    property string report: ""
    property var measures: []      // [{start, end}] in ticks, index = measure number - 1

    // Short summary for the toast (the full log stays in `report`).
    property string headline: ""
    property var notes: []         // what changed, one sentence each
    property var attention: []     // things to look at (silent notes, skipped measures...)
    property var problems: []      // failed checks and errors

    // ---------------------------------------------------------------- output
    // Lines starting with FAIL/ERROR also go to the toast as problems, and
    // WARN lines as things to look at.
    function log(s) {
        report = report + s + "\n";
        var m = /^(FAIL|ERROR|WARN)\s+([\s\S]*)$/.exec(s);
        if (m) {
            if (m[1] === "WARN") {
                addAttention(m[2]);
            } else {
                addProblem(m[2]);
            }
        }
    }
    function clearLog() {
        report = "";
        headline = "";
        notes = [];
        attention = [];
        problems = [];
    }
    function addNote(s) {
        notes = notes.concat([s]);
    }
    function addAttention(s) {
        attention = attention.concat([s]);
    }
    function addProblem(s) {
        problems = problems.concat([s]);
    }
    // failText: how the failure reads in the toast (default: "Check failed: label")
    function pass(ok, label, detail, failText) {
        report = report + (ok ? "PASS  " : "FAIL  ") + label + (detail ? "  (" + detail + ")" : "") + "\n";
        if (!ok) {
            addProblem(failText || ("Check failed: " + label + (detail ? " (" + detail + ")" : "")));
        }
        return ok;
    }

    // --------------------------------------------------------------- helpers
    function staffOfPart(p) {
        return Math.floor(p.startTrack / 4);
    }

    function partName(p) {
        var n = p.longName;
        if (!n || n.length === 0) {
            n = p.partName;
        }
        return (n || "").replace(/\s+/g, " ").trim();
    }

    function partAtStaff(staffIdx) {
        var parts = curScore.parts;
        for (var i = 0; i < parts.length; i++) {
            if (staffOfPart(parts[i]) === staffIdx) {
                return parts[i];
            }
        }
        return null;
    }

    function hasFn(obj, name) {
        return obj && typeof obj[name] === "function";
    }

    function requireApi() {
        if (curScore.spanners === undefined || !hasFn(curScore, "setInstrumentName")
                || !hasFn(curScore, "setPartVisible")) {
            log("FAIL  This plugin needs MuseScore 4.7 or newer (it reads slurs through an API added in 4.7).");
            return false;
        }
        return true;
    }

    // All chords/rests on one track, in score order: [{tick, el}]
    function collectCR(staffIdx, voice) {
        var out = [];
        var c = curScore.newCursor();
        c.track = staffIdx * 4 + voice;
        c.rewind(0);
        while (c.segment) {
            var e = c.element;
            if (e && (e.type === Element.CHORD || e.type === Element.REST)) {
                out.push({ tick: c.tick, el: e });
            }
            c.next();
        }
        return out;
    }

    // Chords/rests on one track with start tick in [a, b)
    function itemsInRange(staffIdx, voice, a, b) {
        var out = [];
        var c = curScore.newCursor();
        c.track = staffIdx * 4 + voice;
        c.rewindToTick(a);
        while (c.segment && c.tick < b) {
            if (c.tick >= a) {
                var e = c.element;
                if (e && (e.type === Element.CHORD || e.type === Element.REST)) {
                    out.push({ tick: c.tick, el: e });
                }
            }
            c.next();
        }
        return out;
    }

    function chordAt(staffIdx, voice, tick) {
        var its = itemsInRange(staffIdx, voice, tick, tick + 1);
        for (var i = 0; i < its.length; i++) {
            if (its[i].tick === tick && its[i].el.type === Element.CHORD) {
                return its[i].el;
            }
        }
        return null;
    }

    function chordCount(staffIdx, voice) {
        var n = 0;
        var items = collectCR(staffIdx, voice);
        for (var i = 0; i < items.length; i++) {
            if (items[i].el.type === Element.CHORD) {
                n++;
            }
        }
        return n;
    }

    // Notes of a chord sorted by pitch (plain JS array of wrappers)
    function sortedNotes(chord) {
        var out = [];
        var ns = chord.notes;
        for (var i = 0; i < ns.length; i++) {
            out.push(ns[i]);
        }
        out.sort(function (a, b) { return a.pitch - b.pitch; });
        return out;
    }

    // Lyrics of a chord as a plain JS array (wrappers are not stable objects).
    function lyricList(chord) {
        var out = [];
        var ly = chord.lyrics;
        if (!ly) {
            return out;
        }
        for (var i = 0; i < ly.length; i++) {
            out.push(ly[i]);
        }
        return out;
    }

    // The lyric CantAI would use: lowest verse with text. {text, syl} or null
    function firstLyric(chord) {
        var arr = lyricList(chord);
        var best = null;
        for (var i = 0; i < arr.length; i++) {
            var t = arr[i].text;
            if (t && String(t).trim().length > 0) {
                if (best === null || arr[i].verse < best.verse) {
                    best = arr[i];
                }
            }
        }
        if (best === null) {
            return null;
        }
        return { text: String(best.text), syl: best.syllabic || 0 };
    }

    function sameLyric(a, b) {
        if (!a || !b) {
            return !a && !b;
        }
        return String(a.text) === String(b.text) && (a.syl || 0) === (b.syl || 0);
    }

    function chordTiedFromPrev(chord) {
        var ns = chord.notes;
        for (var i = 0; i < ns.length; i++) {
            if (ns[i].tieBack) {
                return true;
            }
        }
        return false;
    }

    // Slurs anchored on one staff, grouped by voice: res[voice] = [{start, end, el}]
    function getSlurs(staffIdx) {
        var res = [[], [], [], []];
        var seen = {};
        var sp = curScore.spanners;
        for (var i = 0; i < sp.length; i++) {
            if (sp[i].type !== Element.SLUR) {
                continue;
            }
            var a = sp[i].startElement;
            var b = sp[i].endElement;
            if (!a || !b) {
                continue;
            }
            var tr = a.track;
            if (Math.floor(tr / 4) !== staffIdx) {
                continue;
            }
            var s = a.fraction.ticks;
            var t = b.fraction.ticks;
            var key = tr + ":" + s + ":" + t;
            if (seen[key]) {
                continue;
            }
            seen[key] = true;
            res[tr % 4].push({ start: s, end: t, el: sp[i] });
        }
        return res;
    }

    function voiceStats(staffIdx, voice, slurs) {
        var st = { chords: 0, notes: 0, ties: 0, tupletChords: 0, lyricChords: 0, slurs: 0 };
        var items = collectCR(staffIdx, voice);
        for (var i = 0; i < items.length; i++) {
            var e = items[i].el;
            if (e.type !== Element.CHORD) {
                continue;
            }
            st.chords++;
            var ns = e.notes;
            st.notes += ns.length;
            for (var n = 0; n < ns.length; n++) {
                if (ns[n].tieForward) {
                    st.ties++;
                }
            }
            if (e.tuplet) {
                st.tupletChords++;
            }
            if (firstLyric(e) !== null) {
                st.lyricChords++;
            }
        }
        st.slurs = slurs ? slurs[voice].length : 0;
        return st;
    }

    // ----------------------------------------------------------- measures
    function buildMeasures() {
        var arr = [];
        var m = curScore.firstMeasure;
        while (m) {
            var s = m.tick.ticks;
            arr.push({ start: s, end: s + m.ticks.ticks });
            m = m.nextMeasure;
        }
        measures = arr;
    }
    function measureIndexOf(tick) {
        var arr = measures;
        var lo = 0, hi = arr.length - 1, idx = 0;
        while (lo <= hi) {
            var mid = (lo + hi) >> 1;
            if (arr[mid].start <= tick) { idx = mid; lo = mid + 1; } else { hi = mid - 1; }
        }
        return idx;
    }
    // "m. 38, beat 4.5"
    function where(tick) {
        if (measures.length === 0) {
            buildMeasures();
        }
        var idx = measureIndexOf(tick);
        var beat = (tick - measures[idx].start) / division + 1;
        var b = (Math.round(beat) === beat) ? String(beat) : String(Math.round(beat * 1000) / 1000);
        return "m. " + (idx + 1) + ", beat " + b;
    }
    // [2] -> "m. 3";  [2, 3, 4, 8] -> "mm. 3-5, 9"  (indexes are 0-based)
    function measureList(idxs) {
        var ns = [];
        for (var i = 0; i < idxs.length; i++) {
            ns.push(idxs[i] + 1);
        }
        ns.sort(function (a, b) { return a - b; });
        var parts = [];
        var k = 0;
        while (k < ns.length) {
            var j = k;
            while (j + 1 < ns.length && ns[j + 1] === ns[j] + 1) {
                j++;
            }
            parts.push(j === k ? String(ns[k]) : ns[k] + "-" + ns[j]);
            k = j + 1;
        }
        return (ns.length === 1 ? "m. " : "mm. ") + parts.join(", ");
    }
    // ["Tenor"] -> "Tenor"; ["Tenor", "Bass"] -> "Tenor and Bass"; 3+ -> "A, B, and C"
    function joinAnd(list) {
        if (list.length <= 1) {
            return list.join("");
        }
        if (list.length === 2) {
            return list[0] + " and " + list[1];
        }
        return list.slice(0, list.length - 1).join(", ") + ", and " + list[list.length - 1];
    }
    // changes[r] = measure indexes changed for role r. One sentence per
    // group of parts that changed in the same measures, e.g.
    // "Changed Tenor and Bass notes in m. 3."
    function changeSentences(changes) {
        var groups = [];
        for (var r = 0; r < 4; r++) {
            if (changes[r].length === 0) {
                continue;
            }
            var key = changes[r].join(",");
            var g = null;
            for (var i = 0; i < groups.length; i++) {
                if (groups[i].key === key) {
                    g = groups[i];
                }
            }
            if (!g) {
                g = { key: key, roles: [], idxs: changes[r] };
                groups.push(g);
            }
            g.roles.push(roles[r]);
        }
        var out = [];
        for (var k = 0; k < groups.length; k++) {
            var who = groups[k].roles.length === 4 ? "all four parts'" : joinAnd(groups[k].roles);
            out.push("Changed " + who + " notes in " + measureList(groups[k].idxs) + ".");
        }
        return out;
    }

    // ------------------------------------------------------ find CantAI staves
    // Returns [tenorStaff, leadStaff, bariStaff, bassStaff] or null.
    function findCantai() {
        var res = [-1, -1, -1, -1];
        var parts = curScore.parts;
        var named = 0;
        for (var i = 0; i < parts.length; i++) {
            var nm = partName(parts[i]);
            if (nm.indexOf(namePrefix) !== 0) {
                continue;
            }
            named++;
            var suffix = nm.substring(namePrefix.length).trim().toLowerCase();
            for (var r = 0; r < 4; r++) {
                if (suffix === roles[r].toLowerCase() && res[r] < 0) {
                    res[r] = staffOfPart(parts[i]);
                }
            }
        }
        if (res[0] >= 0 && res[1] >= 0 && res[2] >= 0 && res[3] >= 0) {
            return res;
        }
        if (named > 0) {
            log("Found some parts named CantAI, but not all four (Tenor, Lead, Bari, Bass).");
        }

        var tag = curScore.metaTag(metaTagName);
        if (tag && tag.length > 0) {
            var ids = tag.split(",");
            if (ids.length === 4) {
                var ok = true;
                var used = {};
                for (var k = 0; k < 4; k++) {
                    var s = parseInt(ids[k]);
                    var p = (isNaN(s) || s < 2 || s >= curScore.nstaves) ? null : partAtStaff(s);
                    if (!p || used[s] || p.instrumentId !== instrIds[k]) {
                        ok = false;
                        break;
                    }
                    used[s] = true;
                    res[k] = s;
                }
                if (ok) {
                    return res;
                }
                log("Score metadata points at CantAI staves that no longer match (" + tag + "); ignoring it.");
            }
        }
        return null;
    }

    // ------------------------------------------------------ lyric plan
    // Read one voice as a list of positions for the resolver. A gap in a
    // voice (no rest written, common in voice 2) counts as a rest, exactly
    // like the rest MuseScore puts there on a single-voice CantAI staff.
    function readVoicePositions(staffIdx, voice) {
        var slurs = getSlurs(staffIdx)[voice];
        var starts = {}, ends = {};
        for (var i = 0; i < slurs.length; i++) {
            starts[slurs[i].start] = true;
            ends[slurs[i].end] = true;
        }
        var pos = [];
        var covered = 0;
        var items = collectCR(staffIdx, voice);
        for (var k = 0; k < items.length; k++) {
            var e = items[k].el;
            var t = items[k].tick;
            if (t > covered) {
                pos.push({ tick: covered, rest: true, gap: true });
            }
            if (e.type === Element.REST) {
                pos.push({ tick: t, rest: true });
            } else {
                pos.push({ tick: t, rest: false, lyric: firstLyric(e), tied: chordTiedFromPrev(e),
                           starts: !!starts[t], ends: !!ends[t], added: null, held: false });
            }
            var endT = t + e.actualDuration.ticks;
            if (endT > covered) {
                covered = endT;
            }
        }
        return pos;
    }

    // Decide each note's lyric: its own, held over a tie or slur, or borrowed.
    function resolveRole(pos, chain) {
        var heldText = null;
        var prevInSlurChain = false;
        var depth = 0;
        var silents = [];
        for (var i = 0; i < pos.length; i++) {
            var p = pos[i];
            if (p.rest) {
                heldText = null;
                prevInSlurChain = false;
                depth = 0;
                continue;
            }
            var underSlur = depth > 0 || p.starts || p.ends;
            var isHeld = p.tied || (underSlur && prevInSlurChain && !p.starts);

            if (p.lyric) {
                heldText = p.lyric.text;
            } else if (isHeld && heldText !== null) {
                p.held = true;
            } else {
                var matched = false;
                for (var k = 0; k < chain.length; k++) {
                    var src = chain[k].index[p.tick];
                    if (src && src.lyric) {
                        p.lyric = { text: src.lyric.text, syl: src.lyric.syl };
                        p.added = chain[k].name;
                        heldText = src.lyric.text;
                        matched = true;
                        break;
                    }
                }
                if (!matched) {
                    silents.push(p.tick);
                }
            }

            if (p.starts) {
                depth++;
            }
            if (p.ends) {
                depth = Math.max(0, depth - 1);
            }
            if (underSlur) {
                prevInSlurChain = true;
            }
            if (p.ends || !underSlur) {
                prevInSlurChain = false;
            }
        }
        return silents;
    }

    // sources: 4 x {staff, voice}. Returns {pos, silents}; pos[r][i].lyric is
    // the lyric that chord should end up with (own or filled in), or null.
    function computePlan(sources) {
        var pos = [], index = [];
        for (var r = 0; r < 4; r++) {
            pos.push(readVoicePositions(sources[r].staff, sources[r].voice));
            var ix = {};
            for (var i = 0; i < pos[r].length; i++) {
                if (!pos[r][i].rest) {
                    ix[pos[r][i].tick] = pos[r][i];
                }
            }
            index.push(ix);
        }
        var silents = [[], [], [], []];
        for (var o = 0; o < resolveOrder.length; o++) {
            var role = resolveOrder[o];
            var chain = [];
            for (var c = 0; c < chains[role].length; c++) {
                chain.push({ name: roles[chains[role][c]], index: index[chains[role][c]] });
            }
            silents[role] = resolveRole(pos[role], chain);
        }
        return { pos: pos, silents: silents };
    }

    function originalSources() {
        var out = [];
        for (var r = 0; r < 4; r++) {
            out.push({ staff: srcStaff[r], voice: srcVoice[r] });
        }
        return out;
    }
    function cantaiSources(staves) {
        var out = [];
        for (var r = 0; r < 4; r++) {
            out.push({ staff: staves[r], voice: 0 });
        }
        return out;
    }

    function reportSilents(plan) {
        var total = 0;
        for (var s = 0; s < 4; s++) {
            total += plan.silents[s].length;
        }
        if (total === 0) {
            log("PASS  Every note has a lyric, a tie, or a slur. Nothing will be silent.");
            return;
        }
        log("");
        log(total + " note(s) have no lyric and no tie/slur, so CantAI will leave them silent.");
        log("Usually a missing slur or lyric in the original staves:");
        var spots = [];
        for (var q = 0; q < 4; q++) {
            for (var n = 0; n < plan.silents[q].length; n++) {
                var spot = roles[q] + " " + where(plan.silents[q][n]);
                spots.push(spot);
                log("  " + spot);
            }
        }
        if (total === 1) {
            addAttention(spots[0] + " has no lyric, tie, or slur, so CantAI won't sing it.");
            return;
        }
        var shown = spots.slice(0, 5);
        var msg = total + " notes have no lyric, tie, or slur, so CantAI won't sing them:\n    "
                  + shown.join("\n    ");
        if (total > shown.length) {
            msg += "\n    and " + (total - shown.length) + " more (see Details)";
        }
        addAttention(msg);
    }

    // ------------------------------------------------------ sync record
    // The lyric the plugin last planned for each CantAI chord, so a later
    // update can tell your hand edits apart from lyrics it should refresh.
    function saveSyncRecord(plan) {
        var out = [];
        for (var r = 0; r < 4; r++) {
            var m = {};
            for (var i = 0; i < plan.pos[r].length; i++) {
                var p = plan.pos[r][i];
                if (!p.rest && p.lyric) {
                    m[p.tick] = [String(p.lyric.text), p.lyric.syl || 0];
                }
            }
            out.push(m);
        }
        curScore.setMetaTag(syncTagName, JSON.stringify({ v: 1, roles: out }));
    }
    function loadSyncRecord() {
        var t = curScore.metaTag(syncTagName);
        if (!t || t.length === 0) {
            return null;
        }
        try {
            var o = JSON.parse(t);
            if (o && o.v === 1 && o.roles && o.roles.length === 4) {
                return o.roles;
            }
        } catch (e) {
        }
        return null;
    }

    // ------------------------------------------------------------ visibility
    function anyCantaiShown(staves) {
        for (var i = 0; i < staves.length; i++) {
            var p = partAtStaff(staves[i]);
            if (p && p.show) {
                return true;
            }
        }
        return false;
    }

    // Show or hide the four CantAI parts in one undo step. Returns how many changed.
    function setCantaiVisible(staves, visible) {
        var n = 0;
        curScore.startCmd(visible ? "CantAI: show staves" : "CantAI: hide staves");
        try {
            for (var i = 0; i < staves.length; i++) {
                var p = partAtStaff(staves[i]);
                if (p && p.show !== visible) {
                    curScore.setPartVisible(p, visible);
                    n++;
                }
            }
        } catch (e) {
            curScore.endCmd(true);
            log("FAIL  Couldn't " + (visible ? "show" : "hide") + " the CantAI staves: " + e);
            return -1;
        }
        curScore.endCmd();
        log("INFO  " + (visible ? "Showed " : "Hid ") + n + " CantAI staff/staves");
        return n;
    }

    function runToggle() {
        if (!requireApi()) {
            return;
        }
        var staves = findCantai();
        if (!staves) {
            log("FAIL  No CantAI staves in this score. Run Build staves (Plugins > CantAI) first.");
            return;
        }
        // Any of them showing -> hide all; all hidden -> show all.
        var show = !anyCantaiShown(staves);
        if (setCantaiVisible(staves, show) >= 0) {
            headline = show ? "CantAI staves shown" : "CantAI staves hidden";
        }
    }

    // ------------------------------------------------------------ BUILD
    function stepDiagnostics() {
        log("== Diagnostics ==");
        log("MuseScore " + mscoreMajorVersion + "." + mscoreMinorVersion + "." + mscoreUpdateVersion
            + "  (score saved with " + curScore.mscoreVersion + ")");
        if (!requireApi()) {
            return false;
        }
        log("Staves: " + curScore.nstaves + ", measures: " + curScore.nmeasures + ", division: " + division);
        var parts = curScore.parts;
        for (var i = 0; i < parts.length; i++) {
            log("  staff " + staffOfPart(parts[i]) + ": \"" + partName(parts[i]) + "\"  [" + parts[i].instrumentId + "]");
        }
        var found = findCantai();
        log(found ? ("CantAI staves found at " + found.join(", ")) : "No CantAI staves yet.");
        for (var s = 0; s < 2 && s < curScore.nstaves; s++) {
            var slurs = getSlurs(s);
            for (var v = 0; v < 2; v++) {
                var st = voiceStats(s, v, slurs);
                log("  source staff " + (s + 1) + " voice " + (v + 1) + ": " + st.chords + " chords, "
                    + st.ties + " ties, " + st.slurs + " slurs, " + st.tupletChords + " tuplet chords, "
                    + st.lyricChords + " with lyrics");
            }
        }
        return true;
    }

    // Create the four staves (or find them from a previous run).
    function stepStaves() {
        log("== Step 1: staves ==");
        if (curScore.nstaves < 2) {
            log("FAIL  This score needs at least two staves (Tenor/Lead and Bari/Bass).");
            return null;
        }
        var found = findCantai();
        if (found) {
            log("PASS  Reusing CantAI staves at " + found.join(", "));
            found.reused = true;
            return found;
        }

        var before = curScore.nstaves;
        curScore.startCmd("CantAI: add staves");
        try {
            for (var r = 0; r < 4; r++) {
                curScore.appendPart(instrIds[r]);
            }
        } catch (e) {
            curScore.endCmd(true);
            log("FAIL  appendPart threw: " + e);
            return null;
        }
        curScore.endCmd();

        var after = curScore.nstaves;
        if (!pass(after === before + 4, "Added 4 staves", before + " -> " + after)) {
            return null;
        }
        var staves = [before, before + 1, before + 2, before + 3];

        curScore.startCmd("CantAI: name staves");
        try {
            for (var q = 0; q < 4; q++) {
                var p = partAtStaff(staves[q]);
                curScore.setInstrumentName(p, fraction(0, 1), namePrefix + " " + roles[q]);
                if (hasFn(curScore, "setInstrumentAbbreviature")) {
                    curScore.setInstrumentAbbreviature(p, fraction(0, 1), abbrevs[q]);
                }
            }
            log("PASS  Named the staves CantAI Tenor / Lead / Bari / Bass");
            copyKeySignatures(staves);
        } catch (e2) {
            log("WARN  Naming/key signatures: " + e2);
        }
        curScore.endCmd();

        curScore.setMetaTag(metaTagName, staves.join(","));
        var again = findCantai();
        pass(again !== null && again.join(",") === staves.join(","), "Staves can be found again on the next run",
             again ? again.join(",") : "not found");
        return staves;
    }

    // New parts start in C major; copy the key signature(s) from staff 1.
    function copyKeySignatures(staves) {
        var src = curScore.newCursor();
        src.track = 0;
        src.filter = Segment.KeySig;
        src.rewind(0);
        var keys = [];
        while (src.segment) {
            var e = src.element;
            if (e && e.type === Element.KEYSIG && !e.generated) {
                keys.push({ tick: src.tick, el: e });
            }
            src.next();
        }
        for (var s = 0; s < staves.length; s++) {
            var dst = curScore.newCursor();
            dst.track = staves[s] * 4;
            for (var k = 0; k < keys.length; k++) {
                dst.rewindToTick(keys[k].tick);
                if (dst.segment) {
                    dst.add(keys[k].el.clone());
                }
            }
        }
        log("INFO  Copied " + keys.length + " key signature(s) to the new staves");
    }

    // Copy each source voice into voice 1 of its CantAI staff:
    // paste the whole source staff, swap voices for Lead/Bass, delete voice 2.
    function stepCopyMusic(staves) {
        log("== Step 2: copy music ==");

        var srcSlurs = [getSlurs(0), getSlurs(1)];
        var expected = [];
        for (var r = 0; r < 4; r++) {
            expected.push(voiceStats(srcStaff[r], srcVoice[r], srcSlurs[srcStaff[r]]));
        }

        // A plugin range selection always stops just before the score's last
        // note, so add a temporary empty measure and select up to its start.
        var nMeasures = curScore.nmeasures;
        var end = curScore.lastSegment.tick;
        curScore.startCmd("CantAI: temporary measure");
        curScore.appendMeasures(1);
        curScore.endCmd();
        if (!pass(curScore.nmeasures === nMeasures + 1, "Added a temporary measure at the end")) {
            return false;
        }

        var ok = true;
        try {
            ok = copyPasteSwap(staves, end);
        } catch (e) {
            log("FAIL  Copy/paste threw: " + e);
            ok = false;
        }

        var last = curScore.lastMeasure;
        if (last && last.tick.ticks === end) {
            curScore.startCmd("CantAI: remove temporary measure");
            removeElement(last);
            curScore.endCmd();
        }
        pass(curScore.nmeasures === nMeasures, "Removed the temporary measure",
             curScore.nmeasures + " measures, expected " + nMeasures);
        if (!ok) {
            return false;
        }

        curScore.startCmd("CantAI: keep one voice");
        var removed = 0;
        try {
            for (var d = 0; d < 4; d++) {
                removed += clearVoice(staves[d], 1);
            }
        } catch (e2) {
            curScore.endCmd(true);
            log("FAIL  Removing the other voice threw: " + e2);
            return false;
        }
        curScore.endCmd();
        log("INFO  Removed " + removed + " leftover voice-2 chords");

        var all = true;
        for (var x = 0; x < 4; x++) {
            var got = voiceStats(staves[x], 0, getSlurs(staves[x]));
            var exp = expected[x];
            var v2 = voiceStats(staves[x], 1, null).chords;
            var good = got.chords === exp.chords && got.notes === exp.notes && got.ties === exp.ties
                       && got.tupletChords === exp.tupletChords && got.slurs === exp.slurs && v2 === 0;
            all = pass(good, "CantAI " + roles[x] + " matches staff " + (srcStaff[x] + 1) + " voice " + (srcVoice[x] + 1),
                       "chords " + got.chords + "/" + exp.chords + ", ties " + got.ties + "/" + exp.ties
                       + ", slurs " + got.slurs + "/" + exp.slurs + ", tuplet chords " + got.tupletChords + "/"
                       + exp.tupletChords + ", voice-2 chords left " + v2) && all;
        }
        if (!all) {
            log("HINT  If slurs or lyrics are missing, check the Selection Filter panel "
                + "(View > Selection filter) has everything ticked, then run again.");
        }
        return all;
    }

    function copyPasteSwap(staves, end) {
        for (var c = 0; c < 4; c++) {
            if (curScore.selection.selectRange(0, end, staves[c], staves[c] + 1)) {
                cmd("delete");
            }
        }
        var leftover = 0;
        for (var c2 = 0; c2 < 4; c2++) {
            leftover += chordCount(staves[c2], 0) + chordCount(staves[c2], 1);
        }
        if (!pass(leftover === 0, "Cleared the CantAI staves", leftover + " chords left")) {
            return false;
        }

        for (var s = 0; s < 2; s++) {
            if (!curScore.selection.selectRange(0, end, s, s + 1)) {
                log("FAIL  Could not select source staff " + (s + 1));
                return false;
            }
            cmd("copy");
            for (var t = 0; t < 4; t++) {
                if (srcStaff[t] !== s) {
                    continue;
                }
                if (!curScore.selection.selectRange(0, end, staves[t], staves[t] + 1)) {
                    log("FAIL  Could not select CantAI " + roles[t]);
                    return false;
                }
                cmd("paste");
                var v1 = chordCount(staves[t], 0), v2 = chordCount(staves[t], 1);
                var want1 = chordCount(s, 0), want2 = chordCount(s, 1);
                if (!pass(v1 === want1 && v2 === want2, "Pasted staff " + (s + 1) + " onto CantAI " + roles[t],
                          "voice 1: " + v1 + "/" + want1 + ", voice 2: " + v2 + "/" + want2)) {
                    return false;
                }
            }
        }

        for (var w = 0; w < 4; w++) {
            if (srcVoice[w] !== 1) {
                continue;
            }
            var before = chordCount(staves[w], 0);
            curScore.selection.selectRange(0, end, staves[w], staves[w] + 1);
            cmd("voice-x12");
            var after = chordCount(staves[w], 0);
            if (!pass(after === chordCount(srcStaff[w], srcVoice[w]), "Swapped voices on CantAI " + roles[w],
                      "voice 1 now " + after + " chords (was " + before + ")")) {
                return false;
            }
        }
        curScore.selection.clear();
        return true;
    }

    // Delete all chords (then rests) in one voice of a staff. Returns chords removed.
    function clearVoice(staffIdx, voice) {
        var n = 0;
        var items = collectCR(staffIdx, voice);
        for (var i = 0; i < items.length; i++) {
            if (items[i].el.type === Element.CHORD) {
                removeElement(items[i].el);
                n++;
            }
        }
        var rests = collectCR(staffIdx, voice);
        for (var j = 0; j < rests.length; j++) {
            if (rests[j].el.type === Element.REST && !rests[j].el.tuplet) {
                removeElement(rests[j].el);
            }
        }
        return n;
    }

    // One lyric per chord, verse 1, below the staff (CantAI only reads that).
    function stepLyricsBelow(staves) {
        log("== Step 3: own lyrics below the staff ==");
        var expected = [];
        for (var r = 0; r < 4; r++) {
            expected.push(voiceStats(srcStaff[r], srcVoice[r], null).lyricChords);
        }

        var moved = 0, dropped = 0, extraNotes = [];
        curScore.startCmd("CantAI: lyrics below");
        try {
            for (var s = 0; s < 4; s++) {
                var items = collectCR(staves[s], 0);
                for (var i = 0; i < items.length; i++) {
                    var e = items[i].el;
                    if (e.type !== Element.CHORD) {
                        continue;
                    }
                    var arr = lyricList(e);
                    if (arr.length === 0) {
                        continue;
                    }
                    var keep = 0;
                    for (var k = 1; k < arr.length; k++) {
                        if (arr[k].verse < arr[keep].verse) {
                            keep = k;
                        }
                    }
                    for (var j = 0; j < arr.length; j++) {
                        if (j !== keep) {
                            extraNotes.push(roles[s] + " " + where(items[i].tick) + " \"" + arr[j].text + "\"");
                            removeElement(arr[j]);
                            dropped++;
                        }
                    }
                    var l = arr[keep];
                    if (l.verse !== 0 || l.placement !== Placement.BELOW) {
                        l.verse = 0;
                        l.placement = Placement.BELOW;
                        moved++;
                    }
                }
            }
        } catch (e) {
            curScore.endCmd(true);
            log("FAIL  Lyric clean-up threw: " + e);
            return false;
        }
        curScore.endCmd();
        log("INFO  Moved " + moved + " lyric(s) to verse 1 below the staff; removed " + dropped + " extra");
        for (var x = 0; x < extraNotes.length; x++) {
            log("      extra lyric removed: " + extraNotes[x]);
        }

        var all = true;
        for (var t = 0; t < 4; t++) {
            var got = 0, bad = 0;
            var its = collectCR(staves[t], 0);
            for (var m = 0; m < its.length; m++) {
                if (its[m].el.type !== Element.CHORD) {
                    continue;
                }
                var ls = lyricList(its[m].el);
                if (firstLyric(its[m].el) !== null) {
                    got++;
                }
                for (var z = 0; z < ls.length; z++) {
                    if (ls[z].verse !== 0 || ls[z].placement !== Placement.BELOW) {
                        bad++;
                    }
                }
            }
            all = pass(got === expected[t] && bad === 0, "CantAI " + roles[t] + " own lyrics",
                       got + "/" + expected[t] + " chords with a lyric, " + bad + " not in verse 1 below") && all;
        }
        return all;
    }

    // Fill in lyrics on notes that start a new syllable but have none.
    function stepPropagate(staves) {
        log("== Step 4: fill in lyrics ==");
        var plan = computePlan(cantaiSources(staves));
        var pos = plan.pos;

        var added = 0;
        curScore.startCmd("CantAI: fill lyrics");
        try {
            for (var w = 0; w < 4; w++) {
                var todo = {};
                for (var j = 0; j < pos[w].length; j++) {
                    if (pos[w][j].added) {
                        todo[pos[w][j].tick] = pos[w][j].lyric;
                    }
                }
                var cur = curScore.newCursor();
                cur.track = staves[w] * 4;
                cur.rewind(0);
                while (cur.segment) {
                    var e = cur.element;
                    var ly = todo[cur.tick];
                    if (e && e.type === Element.CHORD && ly) {
                        var l = newElement(Element.LYRICS);
                        l.text = ly.text;
                        if (ly.syl) {
                            l.syllabic = ly.syl;
                        }
                        cur.add(l);
                        added++;
                        delete todo[cur.tick];
                    }
                    cur.next();
                }
            }
        } catch (e2) {
            curScore.endCmd(true);
            log("FAIL  Adding lyrics threw: " + e2);
            return false;
        }
        curScore.endCmd();

        for (var s = 0; s < 4; s++) {
            var notes = 0, own = 0, got = 0, held = 0;
            for (var k = 0; k < pos[s].length; k++) {
                var p = pos[s][k];
                if (p.rest) { continue; }
                notes++;
                if (p.added) { got++; } else if (p.held) { held++; } else if (p.lyric) { own++; }
            }
            log("      CantAI " + roles[s] + ": " + notes + " notes = " + own + " own + " + got + " filled in + "
                + held + " held (tie/slur) + " + plan.silents[s].length + " silent");
        }
        log("INFO  Added " + added + " lyrics");
        addNote("Filled in " + added + " lyric" + (added === 1 ? "" : "s") + " on the CantAI staves.");

        var written = 0, expectedWritten = 0;
        for (var v = 0; v < 4; v++) {
            var its = collectCR(staves[v], 0);
            for (var m = 0; m < its.length; m++) {
                if (its[m].el.type === Element.CHORD && firstLyric(its[m].el) !== null) {
                    written++;
                }
            }
            for (var z = 0; z < pos[v].length; z++) {
                if (!pos[v][z].rest && pos[v][z].lyric) {
                    expectedWritten++;
                }
            }
        }
        pass(written === expectedWritten, "Lyrics in the score match the plan", written + "/" + expectedWritten);
        saveSyncRecord(plan);
        log("INFO  Saved the sync record (used by the two Update plugins)");
        reportSilents(plan);
        return true;
    }

    function runBuild() {
        log("== Build CantAI staves ==");
        if (!stepDiagnostics()) {
            return;
        }
        log("");
        var staves = stepStaves();
        if (!staves) {
            return;
        }
        // Copy/paste hasn't been tried on hidden staves, so show them while
        // Build works; they're hidden again at the end.
        if (staves.reused && setCantaiVisible(staves, true) < 0) {
            return;
        }
        log("");
        if (!stepCopyMusic(staves)) {
            return;
        }
        log("");
        if (!stepLyricsBelow(staves)) {
            return;
        }
        log("");
        if (stepPropagate(staves)) {
            headline = staves.reused ? "CantAI staves rebuilt" : "CantAI staves built";
            notes = [(staves.reused ? "Rebuilt" : "Added") + " the CantAI Tenor, Lead, Bari, and Bass staves ("
                     + measures.length + " measures)."].concat(notes);
            if (setCantaiVisible(staves, false) >= 0) {
                addNote("They're hidden now. Toggle CantAI Staves visibility shows them.");
            }
        }
    }

    // ------------------------------------------------------------ SYNC
    // One string per measure describing the notes of one voice: position,
    // written length, tuplet, pitches, ties; plus the slurs that start or
    // end in the measure. Rests are ignored (a gap and a rest are the same
    // thing to a singer).
    function signatures(staffIdx, voice) {
        var sig = [];
        for (var i = 0; i < measures.length; i++) {
            sig.push("");
        }
        var items = collectCR(staffIdx, voice);
        for (var k = 0; k < items.length; k++) {
            var e = items[k].el;
            if (e.type !== Element.CHORD) {
                continue;
            }
            var mi = measureIndexOf(items[k].tick);
            var d = e.duration;
            var tp = e.tuplet;
            var tup = tp ? (tp.actualNotes + ":" + tp.normalNotes + "@" + tp.fraction.ticks) : "";
            var ns = sortedNotes(e);
            var ps = [];
            for (var n = 0; n < ns.length; n++) {
                ps.push(ns[n].pitch + (ns[n].tieForward ? "~" : ""));
            }
            sig[mi] += (items[k].tick - measures[mi].start) + "/" + d.numerator + ":" + d.denominator
                       + "/" + tup + "/" + ps.join(",") + ";";
        }
        var sl = getSlurs(staffIdx)[voice];
        for (var j = 0; j < sl.length; j++) {
            var key = "S" + sl[j].start + "-" + sl[j].end + ";";
            var a = measureIndexOf(sl[j].start), b = measureIndexOf(sl[j].end);
            sig[a] += key;
            if (b !== a) {
                sig[b] += key;
            }
        }
        return sig;
    }

    function changedMeasures(src, dst) {
        var a = signatures(src.staff, src.voice);
        var b = signatures(dst.staff, dst.voice);
        var out = [];
        for (var i = 0; i < measures.length; i++) {
            if (a[i] !== b[i]) {
                out.push(i);
            }
        }
        return out;
    }

    // Make dst's notes (voice dst.voice) match src's in the given measures:
    // notes, rests, tuplets, ties and slurs. Markings on dst are kept on
    // notes that stay on the same beat. keepLyrics: re-attach dst's own
    // lyrics the same way (used when writing into the original staves).
    function writeVoiceMeasures(src, dst, mlist, keepLyrics, res) {
        if (mlist.length === 0) {
            return true;
        }
        var inSet = {};
        for (var q = 0; q < mlist.length; q++) {
            inSet[mlist[q]] = true;
        }

        curScore.startCmd("CantAI: rewrite measures");
        try {
            // Slurs on dst that start or end in these measures go first; the
            // ones src has are put back afterwards.
            var dsl = getSlurs(dst.staff)[dst.voice];
            for (var s = 0; s < dsl.length; s++) {
                if (inSet[measureIndexOf(dsl[s].start)] || inSet[measureIndexOf(dsl[s].end)]) {
                    removeElement(dsl[s].el);
                }
            }
            for (var i = 0; i < mlist.length; i++) {
                rewriteMeasure(src, dst, mlist[i], keepLyrics, res);
            }
        } catch (e) {
            curScore.endCmd(true);
            log("FAIL  Rewriting measures threw: " + e + (e.lineNumber ? " (line " + e.lineNumber + ")" : ""));
            return false;
        }
        curScore.endCmd();

        fixTies(src, dst, mlist, res);
        fixSlurs(src, dst, inSet, res);
        curScore.selection.clear();
        return true;
    }

    function rewriteMeasure(src, dst, mi, keepLyrics, res) {
        var m = measures[mi];
        var srcItems = itemsInRange(src.staff, src.voice, m.start, m.end);
        for (var i = 0; i < srcItems.length; i++) {
            var tp = srcItems[i].el.tuplet;
            if (tp && tp.tuplet) {
                res.skipped.push(who(res) + "m. " + (mi + 1) + " (a tuplet inside a tuplet)");
                return;
            }
        }

        // Remember what dst had: lyrics, markings, and where it had notes/rests.
        var old = itemsInRange(dst.staff, dst.voice, m.start, m.end);
        var lyr = {}, arts = {}, spans = [];
        for (var k = 0; k < old.length; k++) {
            var e = old[k].el;
            spans.push([old[k].tick, old[k].tick + e.actualDuration.ticks]);
            if (e.type !== Element.CHORD) {
                continue;
            }
            if (keepLyrics) {
                var ls = lyricList(e);
                for (var j = 0; j < ls.length; j++) {
                    (lyr[old[k].tick] = lyr[old[k].tick] || []).push({
                        text: ls[j].text, syl: ls[j].syllabic, verse: ls[j].verse, placement: ls[j].placement });
                }
            }
            var artList = e.articulations;
            for (var a = 0; artList && a < artList.length; a++) {
                (arts[old[k].tick] = arts[old[k].tick] || []).push(artList[a].clone());
            }
        }

        // Clear dst: tuplets first, then chords; in voice 2 also the rests.
        var seen = {};
        for (var t = 0; t < old.length; t++) {
            var tt = old[t].el.topTuplet;
            if (tt) {
                var tk = tt.fraction.ticks;
                if (!seen[tk]) {
                    seen[tk] = true;
                    removeElement(tt);
                }
            }
        }
        var cur = itemsInRange(dst.staff, dst.voice, m.start, m.end);
        for (var c = 0; c < cur.length; c++) {
            if (cur[c].el.type === Element.CHORD) {
                removeElement(cur[c].el);
            }
        }
        if (dst.voice > 0) {
            cur = itemsInRange(dst.staff, dst.voice, m.start, m.end);
            for (var r = 0; r < cur.length; r++) {
                if (cur[r].el.type === Element.REST && !cur[r].el.tuplet) {
                    removeElement(cur[r].el);
                }
            }
        }

        // Write src's chords and rests (if it has any notes in this measure).
        var hasChord = false;
        for (var h = 0; h < srcItems.length; h++) {
            if (srcItems[h].el.type === Element.CHORD) {
                hasChord = true;
            }
        }
        if (hasChord) {
            var w = curScore.newCursor();
            w.track = dst.staff * 4;               // voice 1 always has something at the barline
            w.rewindToTick(m.start);
            if (w.tick !== m.start) {
                throw "could not place the cursor at " + where(m.start);
            }
            w.track = dst.staff * 4 + dst.voice;
            var tupletDone = {};
            for (var n = 0; n < srcItems.length; n++) {
                var se = srcItems[n].el;
                var stp = se.tuplet;
                if (stp) {
                    var sk = stp.fraction.ticks;
                    if (!tupletDone[sk]) {
                        tupletDone[sk] = true;
                        w.addTuplet(fraction(stp.actualNotes, stp.normalNotes), stp.duration);
                    }
                }
                var d = se.duration;
                w.setDuration(d.numerator, d.denominator);
                if (se.type === Element.CHORD) {
                    var ps = sortedNotes(se);
                    w.addNote(ps[0].pitch);
                    for (var p = 1; p < ps.length; p++) {
                        w.addNote(ps[p].pitch, true);
                    }
                } else {
                    w.addRest();
                }
            }
        }

        // Spelling, markings, lyrics; voice 2 gaps where dst had nothing.
        var srcByTick = {};
        for (var b = 0; b < srcItems.length; b++) {
            if (srcItems[b].el.type === Element.CHORD) {
                srcByTick[srcItems[b].tick] = sortedNotes(srcItems[b].el);
            }
        }
        var put = curScore.newCursor();
        put.track = dst.staff * 4 + dst.voice;
        put.rewindToTick(m.start);
        var placed = {};
        while (put.segment && put.tick < m.end) {
            var pe = put.element;
            var pt = put.tick;
            if (pt >= m.start && pe && pe.type === Element.CHORD) {
                var want = srcByTick[pt];
                var have = sortedNotes(pe);
                for (var x = 0; want && x < have.length && x < want.length; x++) {
                    if (have[x].pitch === want[x].pitch) {
                        if (have[x].tpc1 !== want[x].tpc1) { have[x].tpc1 = want[x].tpc1; }
                        if (have[x].tpc2 !== want[x].tpc2) { have[x].tpc2 = want[x].tpc2; }
                    }
                }
                var al = arts[pt] || [];
                for (var y = 0; y < al.length; y++) {
                    put.add(al[y]);
                }
                var ll = lyr[pt] || [];
                for (var z = 0; z < ll.length; z++) {
                    var nl = newElement(Element.LYRICS);
                    nl.text = ll[z].text;
                    nl.syllabic = ll[z].syl;
                    nl.verse = ll[z].verse;
                    nl.placement = ll[z].placement;
                    put.add(nl);
                    res.lyricsKept++;
                }
                placed[pt] = true;
            }
            put.next();
        }
        for (var lt in lyr) {
            if (!placed[lt]) {
                for (var u = 0; u < lyr[lt].length; u++) {
                    res.lyricsDropped.push("\"" + lyr[lt][u].text + "\" at " + who(res) + where(parseInt(lt)));
                }
            }
        }
        if (dst.voice > 0) {
            var nw = itemsInRange(dst.staff, dst.voice, m.start, m.end);
            for (var g = 0; g < nw.length; g++) {
                var ge = nw[g].el;
                if (ge.type !== Element.REST || ge.tuplet) {
                    continue;
                }
                var gs = nw[g].tick, gend = gs + ge.actualDuration.ticks, overlaps = false;
                for (var o = 0; o < spans.length; o++) {
                    if (spans[o][0] < gend && spans[o][1] > gs) {
                        overlaps = true;
                    }
                }
                if (!overlaps) {
                    removeElement(ge);
                }
            }
        }
        res.rewritten++;
    }

    // Ties: make every note in these measures (and the note just before
    // each measure) tie forward exactly when src's note does.
    // cmd("tie") is a toggle: used twice on one note it takes the tie off
    // again. A note tied over a barline is looked at twice when the measures
    // on both sides changed, so `seen` makes sure each note is handled once.
    function fixTies(src, dst, mlist, res) {
        var drop = [], add = [], seen = {};
        for (var i = 0; i < mlist.length; i++) {
            var m = measures[mlist[i]];
            var from = mlist[i] > 0 ? measures[mlist[i] - 1].start : m.start;
            var sItems = itemsInRange(src.staff, src.voice, from, m.end);
            var want = {};
            for (var a = 0; a < sItems.length; a++) {
                if (sItems[a].el.type !== Element.CHORD) {
                    continue;
                }
                var sn = sItems[a].el.notes;
                for (var b = 0; b < sn.length; b++) {
                    if (sn[b].tieForward) {
                        want[sItems[a].tick + ":" + sn[b].pitch] = true;
                    }
                }
            }
            var dItems = itemsInRange(dst.staff, dst.voice, from, m.end);
            for (var c = 0; c < dItems.length; c++) {
                var de = dItems[c].el;
                if (de.type !== Element.CHORD) {
                    continue;
                }
                // Only the last chord of the previous measure matters there.
                if (dItems[c].tick < m.start) {
                    var nextIsInMeasure = c + 1 < dItems.length && dItems[c + 1].tick >= m.start;
                    if (!nextIsInMeasure) {
                        continue;
                    }
                }
                var dn = de.notes;
                for (var d = 0; d < dn.length; d++) {
                    var noteKey = dItems[c].tick + ":" + d;
                    if (seen[noteKey]) {
                        continue;
                    }
                    seen[noteKey] = true;
                    var k = dItems[c].tick + ":" + dn[d].pitch;
                    var has = !!dn[d].tieForward;
                    if (want[k] && !has) {
                        var next = c + 1 < dItems.length ? dItems[c + 1] : null;
                        if (!next) {
                            var more = itemsInRange(dst.staff, dst.voice, m.end, m.end + 1);
                            next = more.length > 0 ? more[0] : null;
                        }
                        var endT = dItems[c].tick + de.actualDuration.ticks;
                        if (next && next.el.type === Element.CHORD && next.tick === endT && hasPitch(next.el, dn[d].pitch)) {
                            add.push({ note: dn[d], where: who(res) + where(dItems[c].tick) });
                        } else {
                            res.tieFail.push(who(res) + where(dItems[c].tick));
                        }
                    } else if (!want[k] && has) {
                        drop.push(dn[d].tieForward);
                    }
                }
            }
        }
        if (drop.length > 0) {
            curScore.startCmd("CantAI: remove ties");
            for (var x = 0; x < drop.length; x++) {
                removeElement(drop[x]);
            }
            curScore.endCmd();
            res.tiesRemoved += drop.length;
        }
        for (var y = 0; y < add.length; y++) {
            if (!add[y].note.tieForward) {
                curScore.selection.select(add[y].note);
                cmd("tie");
            }
            if (add[y].note.tieForward) {
                res.tiesAdded++;
            } else {
                res.tieFail.push(add[y].where);
            }
        }
    }

    function hasPitch(chord, pitch) {
        var ns = chord.notes;
        for (var i = 0; i < ns.length; i++) {
            if (ns[i].pitch === pitch) {
                return true;
            }
        }
        return false;
    }

    // Slurs: put back every src slur that starts or ends in these measures.
    function fixSlurs(src, dst, inSet, res) {
        var ssl = getSlurs(src.staff)[src.voice];
        var have = {};
        var dsl = getSlurs(dst.staff)[dst.voice];
        for (var i = 0; i < dsl.length; i++) {
            have[dsl[i].start + "-" + dsl[i].end] = true;
        }
        for (var j = 0; j < ssl.length; j++) {
            var sl = ssl[j];
            if (!inSet[measureIndexOf(sl.start)] && !inSet[measureIndexOf(sl.end)]) {
                continue;
            }
            if (have[sl.start + "-" + sl.end]) {
                continue;
            }
            var a = chordAt(dst.staff, dst.voice, sl.start);
            var b = chordAt(dst.staff, dst.voice, sl.end);
            if (!a || !b) {
                res.slurFail.push(who(res) + where(sl.start));
                continue;
            }
            curScore.selection.select(sortedNotes(a)[0]);
            curScore.selection.select(sortedNotes(b)[0], true);
            cmd("add-slur");
            cmd("escape");
            res.slursAdded++;
        }
    }

    function newResult() {
        return { role: "", rewritten: 0, skipped: [], lyricsKept: 0, lyricsDropped: [], tiesAdded: 0, tiesRemoved: 0,
                 tieFail: [], slursAdded: 0, slurFail: [] };
    }
    function who(res) {
        return res.role ? res.role + " " : "";
    }

    function reportWriteResult(res) {
        log("INFO  Rewrote " + res.rewritten + " measure(s); ties added " + res.tiesAdded + ", removed "
            + res.tiesRemoved + "; slurs added " + res.slursAdded);
        if (res.lyricsKept > 0) {
            log("INFO  Kept " + res.lyricsKept + " lyric(s) on notes that stayed on the same beat");
        }
        for (var i = 0; i < res.lyricsDropped.length; i++) {
            log("WARN  The lyric " + res.lyricsDropped[i] + " lost its note. Re-add it by hand.");
        }
        for (var j = 0; j < res.skipped.length; j++) {
            log("WARN  Skipped " + res.skipped[j] + ". Update that measure by hand.");
        }
        for (var k = 0; k < res.tieFail.length; k++) {
            log("WARN  Couldn't add a tie at " + res.tieFail[k] + ".");
        }
        for (var s = 0; s < res.slurFail.length; s++) {
            log("WARN  Couldn't add a slur starting at " + res.slurFail[s] + ".");
        }
    }

    // Bring the CantAI lyrics in line with the plan (computed from the
    // original staves), without undoing your hand edits:
    //  - in measures whose notes were just rewritten: use the plan
    //  - elsewhere: a lyric still equal to what the plugin last wrote gets
    //    refreshed; one you changed by hand is left alone
    function syncCantaiLyrics(staves, plan, forced, record) {
        var st = { added: 0, changed: 0, removed: 0, kept: [], blocked: [], noRecord: 0 };
        curScore.startCmd("CantAI: update lyrics");
        try {
            for (var r = 0; r < 4; r++) {
                var want = {};
                for (var i = 0; i < plan.pos[r].length; i++) {
                    var p = plan.pos[r][i];
                    if (!p.rest) {
                        want[p.tick] = p.lyric ? { text: p.lyric.text, syl: p.lyric.syl || 0 } : null;
                    }
                }
                var base = record ? record[r] : null;
                var c = curScore.newCursor();
                c.track = staves[r] * 4;
                c.rewind(0);
                while (c.segment) {
                    var e = c.element;
                    var t = c.tick;
                    if (e && e.type === Element.CHORD && (t in want)) {
                        var target = want[t];
                        var now = firstLyric(e);
                        var was = (base && base[t]) ? { text: base[t][0], syl: base[t][1] } : null;
                        var what = decideLyric(now, target, was, !!forced[r][measureIndexOf(t)], !!record);
                        if (what === "apply") {
                            setChordLyric(c, e, target, st);
                        } else if (what === "keep") {
                            st.kept.push(roles[r] + " " + where(t) + " \"" + (now ? now.text : "") + "\"");
                            // The original's lyric changed since last time, but your
                            // CantAI edit stayed: worth pointing out once.
                            if (!sameLyric(target, was)) {
                                st.blocked.push(roles[r] + " " + where(t) + ": \"" + (now ? now.text : "")
                                                + "\" (original: \"" + (target ? target.text : "") + "\")");
                            }
                        } else if (what === "noRecord") {
                            st.noRecord++;
                        }
                    }
                    c.next();
                }
            }
        } catch (ex) {
            curScore.endCmd(true);
            log("FAIL  Updating lyrics threw: " + ex + (ex.lineNumber ? " (line " + ex.lineNumber + ")" : ""));
            return null;
        }
        curScore.endCmd();
        saveSyncRecord(plan);
        return st;
    }

    // now: lyric on the CantAI chord; target: what the plan says; was: what
    // the plugin wrote last time (sync record). Returns "same", "apply",
    // "keep" (a hand edit) or "noRecord".
    function decideLyric(now, target, was, forced, hasRecord) {
        if (sameLyric(now, target)) {
            return "same";
        }
        if (forced) {
            return "apply";
        }
        if (!hasRecord) {
            return "noRecord";
        }
        return sameLyric(now, was) ? "apply" : "keep";
    }

    function setChordLyric(cursor, chord, target, st) {
        var arr = lyricList(chord);
        if (target === null) {
            for (var i = 0; i < arr.length; i++) {
                removeElement(arr[i]);
            }
            if (arr.length > 0) {
                st.removed++;
            }
            return;
        }
        if (arr.length === 0) {
            var nl = newElement(Element.LYRICS);
            nl.text = target.text;
            if (target.syl) {
                nl.syllabic = target.syl;
            }
            cursor.add(nl);
            st.added++;
            return;
        }
        var keep = 0;
        for (var k = 1; k < arr.length; k++) {
            if (arr[k].verse < arr[keep].verse) {
                keep = k;
            }
        }
        for (var j = 0; j < arr.length; j++) {
            if (j !== keep) {
                removeElement(arr[j]);
            }
        }
        var l = arr[keep];
        if (String(l.text) !== String(target.text)) {
            l.text = target.text;
        }
        if ((l.syllabic || 0) !== (target.syl || 0)) {
            l.syllabic = target.syl || 0;
        }
        if (l.verse !== 0) {
            l.verse = 0;
        }
        if (l.placement !== Placement.BELOW) {
            l.placement = Placement.BELOW;
        }
        st.changed++;
    }

    function reportLyricSync(st) {
        if (!st) {
            return;
        }
        log("INFO  CantAI lyrics: " + st.added + " added, " + st.changed + " changed, " + st.removed + " removed");
        if (st.kept.length > 0) {
            log("INFO  Kept " + st.kept.length + " lyric(s) you edited on the CantAI staves:");
            for (var i = 0; i < st.kept.length && i < 40; i++) {
                log("        " + st.kept[i]);
            }
            if (st.kept.length > 40) {
                log("        ... and " + (st.kept.length - 40) + " more");
            }
        }
        if (st.blocked.length > 0) {
            var b = st.blocked.slice(0, 4);
            addAttention("Kept your CantAI lyric edit, though the original's lyric changed too:\n    " + b.join("\n    ")
                         + (st.blocked.length > b.length ? "\n    and " + (st.blocked.length - b.length) + " more" : ""));
        }
        if (st.noRecord > 0) {
            report = report + "WARN  " + st.noRecord + " CantAI lyric(s) differ from the original, but this score "
                + "has no sync record yet, so they were left alone. A sync record has been saved now.\n";
            addAttention(st.noRecord + " CantAI lyric(s) differ from the original and were left alone. "
                         + "Run Build staves once to reset them.");
        }
    }
    function lyricChanges(st) {
        return st ? st.added + st.changed + st.removed : 0;
    }

    function checkAllMatch(pairs) {
        var all = true;
        for (var r = 0; r < 4; r++) {
            var diff = changedMeasures(pairs[r].a, pairs[r].b);
            all = pass(diff.length === 0, pairs[r].label,
                       diff.length === 0 ? "all " + measures.length + " measures" : "still different: " + measureList(diff),
                       pairs[r].differs + " in " + measureList(diff) + ".") && all;
        }
        return all;
    }

    function runUpdateCantai() {
        log("== Sync original -> CantAI staves ==");
        if (!requireApi()) {
            return;
        }
        var staves = findCantai();
        if (!staves) {
            log("FAIL  No CantAI staves in this score. Run Build staves (Plugins > CantAI) first.");
            return;
        }
        var res = newResult();
        var forced = [];
        var pairs = [];
        var changes = [];
        for (var r = 0; r < 4; r++) {
            var src = { staff: srcStaff[r], voice: srcVoice[r] };
            var dst = { staff: staves[r], voice: 0 };
            var ch = changedMeasures(src, dst);
            changes.push(ch);
            log(roles[r] + ": " + (ch.length === 0 ? "no note changes" : "notes changed in " + measureList(ch)));
            res.role = "CantAI " + roles[r];
            if (!writeVoiceMeasures(src, dst, ch, false, res)) {
                return;
            }
            var set = {};
            for (var i = 0; i < ch.length; i++) {
                set[ch[i]] = true;
            }
            forced.push(set);
            pairs.push({ a: src, b: dst, label: "CantAI " + roles[r] + " matches staff " + (src.staff + 1)
                         + " voice " + (src.voice + 1),
                         differs: "CantAI " + roles[r] + " still differs from the original" });
        }
        reportWriteResult(res);
        checkAllMatch(pairs);

        var plan = computePlan(originalSources());
        var st = syncCantaiLyrics(staves, plan, forced, loadSyncRecord());
        reportLyricSync(st);

        var sent = changeSentences(changes);
        var nl = lyricChanges(st);
        headline = sent.length > 0 ? "CantAI staves updated" : (nl > 0 ? "CantAI lyrics updated" : "Already in sync");
        for (var k = 0; k < sent.length; k++) {
            addNote(sent[k]);
        }
        if (nl > 0) {
            addNote("Updated " + nl + " CantAI lyric" + (nl === 1 ? "" : "s") + ".");
        }
        if (sent.length === 0 && nl === 0) {
            addNote("The CantAI staves already match the original.");
        }
        reportSilents(plan);
    }

    function runUpdateOriginal() {
        log("== Sync CantAI staves -> original ==");
        if (!requireApi()) {
            return;
        }
        var staves = findCantai();
        if (!staves) {
            log("FAIL  No CantAI staves in this score. Run Build staves (Plugins > CantAI) first.");
            return;
        }
        var res = newResult();
        var pairs = [];
        var none = [];
        var changes = [];
        for (var r = 0; r < 4; r++) {
            var src = { staff: staves[r], voice: 0 };
            var dst = { staff: srcStaff[r], voice: srcVoice[r] };
            var ch = changedMeasures(src, dst);
            changes.push(ch);
            log(roles[r] + ": " + (ch.length === 0 ? "no note changes" : "notes changed in " + measureList(ch)
                + " (writing to staff " + (dst.staff + 1) + " voice " + (dst.voice + 1) + ")"));
            res.role = roles[r];
            if (!writeVoiceMeasures(src, dst, ch, true, res)) {
                return;
            }
            none.push({});
            pairs.push({ a: src, b: dst, label: "Staff " + (dst.staff + 1) + " voice " + (dst.voice + 1)
                         + " matches CantAI " + roles[r],
                         differs: roles[r] + " (staff " + (dst.staff + 1) + " voice " + (dst.voice + 1)
                                  + ") still differs from CantAI " + roles[r] });
        }
        reportWriteResult(res);
        checkAllMatch(pairs);

        // New notes on the CantAI staves may need lyrics now; refresh them
        // the same careful way (your hand-edited CantAI lyrics stay).
        var plan = computePlan(originalSources());
        var st = syncCantaiLyrics(staves, plan, none, loadSyncRecord());
        reportLyricSync(st);

        var sent = changeSentences(changes);
        var nl = lyricChanges(st);
        headline = sent.length > 0 ? "Original updated" : "Already in sync";
        for (var k = 0; k < sent.length; k++) {
            addNote(sent[k]);
        }
        if (sent.length === 0) {
            addNote("The original already matches the CantAI staves.");
        }
        if (nl > 0) {
            addNote("Updated " + nl + " CantAI lyric" + (nl === 1 ? "" : "s") + " to fit.");
        }
        reportSilents(plan);
    }

    // ------------------------------------------------------------ report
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

    function summaryText() {
        var out = [headline];
        for (var i = 0; i < notes.length; i++) {
            out.push(notes[i]);
        }
        if (attention.length > 0) {
            out.push("");
            out.push("Worth a look:");
            for (var a = 0; a < attention.length; a++) {
                out.push("- " + attention[a]);
            }
        }
        if (problems.length > 0) {
            out.push("");
            out.push("Problems:");
            for (var p = 0; p < problems.length; p++) {
                out.push("- " + problems[p]);
            }
        }
        return out.join("\n");
    }

    function showReport(save) {
        if (headline === "") {
            headline = problems.length > 0 ? "Couldn't finish" : "Done";
        } else if (problems.length > 0) {
            headline = headline + ", with problems";
        }
        var stamp = new Date().toLocaleString();
        report = title + " " + version + "  (" + stamp + ")\n\n" + summaryText()
                 + "\n\n------------------------------ details ------------------------------\n" + report;
        if (save) {
            try {
                curScore.setMetaTag(reportTagName, report);
            } catch (e) {
                console.log("CantAI: could not save report: " + e);
            }
        }
        console.log(report);
        try {
            showToast();
        } catch (e2) {
            console.log("CantAI: could not show the toast (" + e2 + "); opening the report window");
            openDetails();
        }
    }

    // ------------------------------------------------------------ toast
    property string toastTitle: ""
    property string toastBody: ""
    property var toastAttention: []
    property var toastProblems: []
    property string toastAccent: "#4caf50"
    property bool toastSticky: false

    function showToast() {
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

    function runMode(mode) {
        clearLog();
        // The visibility toggle keeps quiet: it doesn't replace the last
        // report and only pops up if something went wrong.
        if (mode === "toggle") {
            try {
                runToggle();
            } catch (et) {
                log("ERROR  Unexpected error: " + et);
            }
            if (problems.length > 0) {
                showReport(false);
            }
            return;
        }
        // Leave a marker first, so "Show last report" can tell a run that
        // started but never finished from one that never started.
        try {
            curScore.setMetaTag(reportTagName, title + " " + version + "  (" + new Date().toLocaleString()
                + ")\n\nThis run started but did not finish, so there is no report. Please send this text "
                + "and a description of what you did just before.");
        } catch (e0) {
            console.log("CantAI: could not save start marker: " + e0);
        }
        try {
            buildMeasures();
            if (mode === "build") {
                runBuild();
            } else if (mode === "toCantai") {
                runUpdateCantai();
            } else if (mode === "toOriginal") {
                runUpdateOriginal();
            }
        } catch (e) {
            log("ERROR  Unexpected error: " + e + (e.lineNumber ? " (line " + e.lineNumber + ")" : ""));
        }
        curScore.selection.clear();
        showReport(true);
    }

    onRun: {
        runMode("toCantai");
    }

    // ------------------------------------------------------------ toast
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

    // ------------------------------------------------------------ full report
    Window {
        id: reportWindow
        title: "Update CantAI to match original: details"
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
