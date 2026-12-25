// What Build staves, the two Update plugins and Toggle CantAI Staves visibility
// share. Each plugin's .qml file calls run() with its mode. This file uses the
// plugin's own names (curScore, cmd, title, runReport), so it can't be a
// ".pragma library".
//
// Staff 1 voice 1 = Tenor, staff 1 voice 2 = Lead,
// staff 2 voice 1 = Bari,  staff 2 voice 2 = Bass.
//
// Nothing here opens a dialog while it works: MuseScore 4 ignores cmd("paste"),
// cmd("tie") and the like while a plugin dialog has focus
// (github.com/musescore/MuseScore/issues/24673).

var roles = ["Tenor", "Lead", "Bari", "Bass"];
var abbrevs = ["cT", "cL", "cBa", "cBs"];
var srcStaff = [0, 0, 1, 1];
var srcVoice = [0, 1, 0, 1];
var instrIds = ["tenor", "tenor", "baritone", "bass"];
// Lyric fallback order per role (Lead never borrows; it's the melody).
// Indexes into roles[].
var chains = [[1, 2, 3], [], [1, 0, 3], [2, 1, 0]];
// Order roles are resolved in. Later roles can borrow lyrics that
// earlier roles received.
var resolveOrder = [1, 0, 2, 3];
var namePrefix = "CantAI";
var metaTagName = "cantaiStaves";
var reportTagName = "cantaiReport";
var syncTagName = "cantaiSync";

var report = "";
var measures = [];      // [{start, end}] in ticks, index = measure number - 1

// Short summary for the toast (the full log stays in `report`).
var headline = "";
var notes = [];         // what changed, one sentence each
var attention = [];     // things to look at (silent notes, skipped measures...)
var problems = [];      // failed checks and errors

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
function check(ok, label, detail, failText) {
    report = report + (ok ? "PASS  " : "FAIL  ") + label + (detail ? "  (" + detail + ")" : "") + "\n";
    if (!ok) {
        addProblem(failText || ("Check failed: " + label + (detail ? " (" + detail + ")" : "")));
    }
    return ok;
}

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

var askReasons = {
    unknown: "This score has no record of which side changed last in ",
    undone: "It looks like an earlier update was undone in ",
    empty: "This would delete every note in ",
    both: "Both sides changed in ",
    markings: "This would remove grace notes, noteheads, fingerings, lyric lines or similar markings in "
};
// items: [{role, measure}]. "Tenor and Lead m. 3; Bass mm. 5-6"
function placesText(items) {
    var byRole = [[], [], [], []];
    for (var i = 0; i < items.length; i++) {
        byRole[items[i].role].push(items[i].measure);
    }
    var groups = [];
    for (var r = 0; r < 4; r++) {
        var list = measureList(byRole[r]);
        var g = null;
        for (var k = 0; k < groups.length; k++) {
            if (groups[k].list === list) {
                g = groups[k];
            }
        }
        if (byRole[r].length > 0 && g) {
            g.roles.push(roles[r]);
        } else if (byRole[r].length > 0) {
            groups.push({ list: list, roles: [roles[r]] });
        }
    }
    var out = [];
    for (var j = 0; j < groups.length; j++) {
        out.push((groups[j].roles.length === 4 ? "all four parts" : joinAnd(groups[j].roles)) + " " + groups[j].list);
    }
    return out.join("; ");
}
function reportAsks(asks) {
    for (var reason in askReasons) {
        var items = [];
        for (var i = 0; i < asks.length; i++) {
            if (asks[i].reason === reason) {
                items.push(asks[i]);
            }
        }
        if (items.length > 0) {
            log("WARN  " + askReasons[reason] + placesText(items) + ", so I left "
                + (items.length === 1 ? "it" : "those measures") + " alone.");
        }
    }
}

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

// What the plugins last left in step, kept in the score's properties:
//   lyrics[role]         {tick: [text, syllabic]}, the lyric last planned
//   oldLyrics[role]      {tick: [lyrics replaced earlier]}, null for none
//   notes[role]          [[hash, hash without ties and slurs]] per measure
//   replaced[side][role] {measure: [hashes of notes replaced earlier]}
//   layout               hash of where the measures start
//   source               which parts the top two staves belong to
//   confirm              what a second run would go ahead with
// Undo doesn't bring these properties back, so the "replaced" lists are how an
// update notices that an earlier one was undone.
function newSyncRecord() {
    return { v: 2, lyrics: null, oldLyrics: [{}, {}, {}, {}], notes: null,
             replaced: { original: [{}, {}, {}, {}], cantai: [{}, {}, {}, {}] },
             layout: "", source: null, confirm: null };
}
function saveSyncRecord(record) {
    curScore.setMetaTag(syncTagName, JSON.stringify(record));
}
function plannedLyrics(plan) {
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
    return out;
}
function loadSyncRecord() {
    var record = newSyncRecord();
    var saved = null;
    try {
        saved = JSON.parse(curScore.metaTag(syncTagName) || "null");
    } catch (e) {
        log("INFO  The saved sync record can't be read; starting a new one.");
    }
    if (saved && saved.v === 2) {
        for (var key in record) {
            if (saved[key]) {
                record[key] = saved[key];
            }
        }
    } else if (saved && saved.v === 1 && saved.roles) {
        record.lyrics = saved.roles;       // written by 0.3.5 and older
    }
    if (record.layout !== measureLayout()) {
        record.notes = null;               // measures were added or removed
    }
    return record;
}
function measureLayout() {
    var starts = [];
    for (var i = 0; i < measures.length; i++) {
        starts.push(measures[i].start);
    }
    return hash(starts.join(",") + "," + (measures.length ? measures[measures.length - 1].end : ""));
}

// A short fingerprint of a string (cyrb53).
function hash(text) {
    var a = 0xdeadbeef, b = 0x41c6ce57;
    for (var i = 0; i < text.length; i++) {
        var c = text.charCodeAt(i);
        a = Math.imul(a ^ c, 2654435761);
        b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

// Asks before replacing anything: the first run only reports what it left
// alone, and running the same plugin again soon goes ahead. `what` describes
// exactly what would be replaced, so any change in between asks again.
var confirmMinutes = 10;
function isConfirmed(record, mode, what) {
    var c = record.confirm;
    return !!c && c.mode === mode && c.what === hash(what) && Date.now() < c.until;
}
function askToConfirm(record, mode, what) {
    record.confirm = { mode: mode, what: hash(what), until: Date.now() + confirmMinutes * 60000 };
}

// The original has to be on the top two staves. Returns why not, or "".
function sourceStaffProblem(staves, record) {
    for (var i = 0; i < staves.length; i++) {
        if (staves[i] < 2) {
            return "A CantAI staff is among the top two staves, where the original has to be. Move it back down.";
        }
    }
    var now = sourceParts();
    if (record.source && record.source.join("|") !== now.join("|")) {
        return "The top two staves aren't the ones the CantAI staves were built from (they were \""
               + record.source.join("\" and \"") + "\", now \"" + now.join("\" and \"") + "\").";
    }
    return "";
}
function sourceParts() {
    var out = [];
    for (var s = 0; s < 2; s++) {
        var parts = curScore.parts;
        for (var i = 0; i < parts.length; i++) {
            if (parts[i].startTrack <= s * 4 && s * 4 < parts[i].endTrack) {
                out.push(partName(parts[i]));
            }
        }
    }
    return out;
}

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
        log("PASS  Using the CantAI staves at " + found.join(", "));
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
    if (!check(after === before + 4, "Added 4 staves", before + " -> " + after)) {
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
    check(again !== null && again.join(",") === staves.join(","), "Staves can be found again on the next run",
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
    if (!check(curScore.nmeasures === nMeasures + 1, "Added a temporary measure at the end")) {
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
    check(curScore.nmeasures === nMeasures, "Removed the temporary measure",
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
        all = check(good, "CantAI " + roles[x] + " matches staff " + (srcStaff[x] + 1) + " voice " + (srcVoice[x] + 1),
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
    if (!check(leftover === 0, "Cleared the CantAI staves", leftover + " chords left")) {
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
            if (!check(v1 === want1 && v2 === want2, "Pasted staff " + (s + 1) + " onto CantAI " + roles[t],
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
        if (!check(after === chordCount(srcStaff[w], srcVoice[w]), "Swapped voices on CantAI " + roles[w],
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
        all = check(got === expected[t] && bad === 0, "CantAI " + roles[t] + " own lyrics",
                   got + "/" + expected[t] + " chords with a lyric, " + bad + " not in verse 1 below") && all;
    }
    return all;
}

// Fill in lyrics on notes that start a new syllable but have none.
function stepPropagate(staves, before) {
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
    check(written === expectedWritten, "Lyrics in the score match the plan", written + "/" + expectedWritten);
    recordBuild(staves, plan, before);
    log("INFO  Saved the sync record (used by the two Update plugins)");
    reportSilents(plan);
    return true;
}

// What you changed on the CantAI staves since the last run, which a rebuild
// would remove.
function cantaiEdits(staves, record) {
    var out = { places: [], lyrics: [], states: [] };
    var plan = record.lyrics ? null : computePlan(originalSources());
    for (var r = 0; r < 4; r++) {
        var mine = measureStates(partOn("cantai", r, staves)), theirs = measureStates(partOn("original", r, staves));
        for (var i = 0; i < measures.length; i++) {
            var last = record.notes ? record.notes[r][i] : null;
            if (mine[i].full !== theirs[i].full && !mine[i].empty && (!last || mine[i].full !== last[0])) {
                out.places.push({ role: r, measure: i });
                out.states.push(mine[i].full);
            }
        }
        var expected = {};
        for (var k = 0; plan && k < plan.pos[r].length; k++) {
            expected[plan.pos[r][k].tick] = plan.pos[r][k].lyric || null;
        }
        var chords = collectCR(staves[r], 0);
        for (var c = 0; c < chords.length; c++) {
            if (chords[c].el.type !== Element.CHORD) {
                continue;
            }
            var t = chords[c].tick;
            var now = firstLyric(chords[c].el);
            var was = plan ? expected[t] : recordedLyric(record, r, t);
            var what = decideLyric(now, was, was, record.oldLyrics[r][t], true, false);
            if (what === "keep") {
                out.lyrics.push(roles[r] + " " + where(t) + " \"" + (now ? now.text : "") + "\"");
            }
        }
    }
    return out;
}

// Before a rebuild: true if there is nothing of yours to lose, or this is the
// second run in a row.
function mayRebuild(staves, record) {
    var wrongStaves = sourceStaffProblem(staves, record);
    if (Math.min.apply(null, staves) < 2) {
        log("FAIL  " + wrongStaves + " Nothing was changed.");
        return false;
    }
    var edits = cantaiEdits(staves, record);
    var what = JSON.stringify([wrongStaves, edits.states, edits.lyrics]);
    if ((!wrongStaves && edits.places.length === 0 && edits.lyrics.length === 0) || isConfirmed(record, "build", what)) {
        return true;
    }
    if (wrongStaves) {
        log("WARN  " + wrongStaves + " Building again copies from the staves that are on top now.");
    }
    if (edits.places.length > 0) {
        log("WARN  " + (record.notes ? "You changed notes on the CantAI staves in "
                                     : "The CantAI staves differ from the original in ")
            + placesText(edits.places) + ". Building again replaces them with the original's.");
    }
    if (edits.lyrics.length > 0) {
        log("WARN  You changed " + edits.lyrics.length + " lyric" + (edits.lyrics.length === 1 ? "" : "s")
            + " on the CantAI staves, starting with " + edits.lyrics[0] + ". Building again removes "
            + (edits.lyrics.length === 1 ? "it." : "them."));
    }
    askToConfirm(record, "build", what);
    saveSyncRecord(record);
    headline = "Nothing rebuilt yet";
    addNote("To rebuild anyway, run " + title + " again within " + confirmMinutes + " minutes.");
    return false;
}

// After a build both sides match everywhere.
function recordBuild(staves, plan, before) {
    var record = newSyncRecord();
    record.notes = [];
    for (var r = 0; r < 4; r++) {
        record.notes.push(measureStates(partOn("cantai", r, staves)).map(function (m) { return [m.full, m.bare]; }));
        for (var i = 0; before && i < before[r].length; i++) {
            if (before[r][i].full !== record.notes[r][i][0]) {
                record.replaced.cantai[r][i] = [before[r][i].full];
            }
        }
        for (var k = 0; k < plan.pos[r].length; k++) {
            if (plan.pos[r][k].added) {
                rememberLyric(record, r, plan.pos[r][k].tick, null);
            }
        }
    }
    record.lyrics = plannedLyrics(plan);
    record.layout = measureLayout();
    record.source = sourceParts();
    saveSyncRecord(record);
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
    var before = null;
    if (staves.reused) {
        if (!mayRebuild(staves, loadSyncRecord())) {
            return;
        }
        before = [0, 1, 2, 3].map(function (r) { return measureStates(partOn("cantai", r, staves)); });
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
    if (stepPropagate(staves, before)) {
        headline = staves.reused ? "CantAI staves rebuilt" : "CantAI staves built";
        notes = [(staves.reused ? "Rebuilt" : "Added") + " the CantAI Tenor, Lead, Bari, and Bass staves ("
                 + measures.length + " measures)."].concat(notes);
        if (setCantaiVisible(staves, false) >= 0) {
            addNote("They're hidden now. Toggle CantAI Staves visibility shows them.");
        }
    }
}

// One string per measure describing the notes of one voice: position,
// written length, tuplet, pitches, ties; plus the slurs that start or
// end in the measure. Rests are ignored (a gap and a rest are the same
// thing to a singer). bare: leave out ties and slurs.
function signatures(staffIdx, voice, bare) {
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
            ps.push(ns[n].pitch + (!bare && ns[n].tieForward ? "~" : ""));
        }
        sig[mi] += (items[k].tick - measures[mi].start) + "/" + d.numerator + ":" + d.denominator
                   + "/" + tup + "/" + ps.join(",") + ";";
    }
    var sl = bare ? [] : getSlurs(staffIdx)[voice];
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

// [{full, bare, empty}] per measure, hashed.
function measureStates(at) {
    var full = signatures(at.staff, at.voice, false), bare = signatures(at.staff, at.voice, true);
    var out = [];
    for (var i = 0; i < full.length; i++) {
        out.push({ full: hash(full[i]), bare: hash(bare[i]), empty: bare[i] === "" });
    }
    return out;
}

// What to do about a measure where the two sides differ. from/to: its state
// on the side being copied from and to. last: [full, bare] from the last time
// they matched. fromOld/toOld: notes earlier runs replaced on each side.
// Returns "copy", "leave" (only the other side changed) or a reason to ask.
function decideMeasure(from, to, last, fromOld, toOld) {
    if (!last) {
        return "unknown";
    }
    if (looksUndone(from, last, fromOld) || looksUndone(to, last, toOld)) {
        return "undone";
    }
    if (to.full === last[0]) {
        return from.empty && !to.empty ? "empty" : "copy";
    }
    return from.full === last[0] ? "leave" : "both";
}
// True for notes an earlier run replaced, or that run's notes without its
// ties and slurs, which are undo steps of their own.
function looksUndone(state, last, old) {
    return !!old && state.full !== last[0] && (old.indexOf(state.full) >= 0 || state.bare === last[1]);
}

// Make dst's notes (voice dst.voice) match src's in the given measures:
// notes, rests, tuplets, ties and slurs. Where the rhythm is the same, only
// the pitches change and everything on the notes stays. Otherwise the measure
// is rewritten, keeping lyrics and articulations on notes that stay on the
// same beat. lostLyric(tick, lyric) says whether to report a lyric whose note
// is gone.
function writeVoiceMeasures(src, dst, mlist, lostLyric, res) {
    if (mlist.length === 0) {
        return true;
    }
    var inSet = {}, rewrite = {}, samePlaces = [];
    for (var q = 0; q < mlist.length; q++) {
        inSet[mlist[q]] = true;
        if (sameRhythm(src, dst, mlist[q])) {
            samePlaces.push(mlist[q]);
        } else {
            rewrite[mlist[q]] = true;
        }
    }

    curScore.startCmd("CantAI: rewrite measures");
    try {
        // Slurs on dst that touch these measures go first, unless src has the
        // same one and its notes stay. fixSlurs adds the missing ones.
        var wanted = {};
        var ssl = getSlurs(src.staff)[src.voice];
        for (var w = 0; w < ssl.length; w++) {
            wanted[ssl[w].start + "-" + ssl[w].end] = true;
        }
        var dsl = getSlurs(dst.staff)[dst.voice];
        for (var s = 0; s < dsl.length; s++) {
            var a = measureIndexOf(dsl[s].start), b = measureIndexOf(dsl[s].end);
            var stays = wanted[dsl[s].start + "-" + dsl[s].end] && !rewrite[a] && !rewrite[b];
            if ((inSet[a] || inSet[b]) && !stays) {
                removeElement(dsl[s].el);
            }
        }
        for (var i = 0; i < samePlaces.length; i++) {
            changePitches(src, dst, samePlaces[i], res);
        }
        for (var mi in rewrite) {
            rewriteMeasure(src, dst, Number(mi), lostLyric, res);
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

function chordsInMeasure(at, mi) {
    var items = itemsInRange(at.staff, at.voice, measures[mi].start, measures[mi].end);
    return items.filter(function (it) { return it.el.type === Element.CHORD; });
}

// True if both have chords on the same beats, with the same written lengths,
// tuplets and number of notes.
function sameRhythm(a, b, mi) {
    var x = chordsInMeasure(a, mi), y = chordsInMeasure(b, mi);
    if (x.length !== y.length) {
        return false;
    }
    for (var i = 0; i < x.length; i++) {
        var p = x[i].el, q = y[i].el;
        if (x[i].tick !== y[i].tick || p.actualDuration.ticks !== q.actualDuration.ticks
                || p.duration.numerator !== q.duration.numerator || p.duration.denominator !== q.duration.denominator
                || p.notes.length !== q.notes.length || !p.tuplet !== !q.tuplet
                || (p.tuplet && (p.tuplet.actualNotes !== q.tuplet.actualNotes
                                 || p.tuplet.fraction.ticks !== q.tuplet.fraction.ticks))) {
            return false;
        }
    }
    return true;
}

function changePitches(src, dst, mi, res) {
    var from = chordsInMeasure(src, mi), to = chordsInMeasure(dst, mi);
    for (var i = 0; i < from.length; i++) {
        var want = sortedNotes(from[i].el), have = sortedNotes(to[i].el);
        for (var n = 0; n < want.length; n++) {
            if (have[n].pitch !== want[n].pitch) {
                have[n].pitch = want[n].pitch;
                have[n].tpc1 = want[n].tpc1;
                have[n].tpc2 = want[n].tpc2;
            }
        }
    }
    res.rewritten++;
}

// True if rewriting this measure would lose something the plugin can't put
// back: grace notes, special noteheads, fingerings, lyric lines and so on.
function hasOtherMarkings(at, mi) {
    var chords = chordsInMeasure(at, mi);
    for (var i = 0; i < chords.length; i++) {
        var c = chords[i].el;
        if ((c.graceNotes && c.graceNotes.length > 0) || c.arpeggio || c.tremoloSingleChord || c.tremoloTwoChord) {
            return true;
        }
        for (var n = 0; n < c.notes.length; n++) {
            var note = c.notes[n];
            if (note.headGroup || note.small || note.visible === false || count(note.elements) > 0
                    || count(note.spannerForward) > 0 || count(note.spannerBack) > 0) {
                return true;
            }
        }
        var lyrics = lyricList(c);
        for (var l = 0; l < lyrics.length; l++) {
            if (lyrics[l].lyricTicks && lyrics[l].lyricTicks.ticks > 0) {
                return true;
            }
        }
    }
    return false;
}
function count(list) {
    return list ? list.length : 0;
}

function rewriteMeasure(src, dst, mi, lostLyric, res) {
    var m = measures[mi];
    var srcItems = itemsInRange(src.staff, src.voice, m.start, m.end);

    // Remember what dst had: lyrics, markings, and where it had notes/rests.
    var old = itemsInRange(dst.staff, dst.voice, m.start, m.end);
    var lyr = {}, arts = {}, spans = [];
    for (var k = 0; k < old.length; k++) {
        var e = old[k].el;
        spans.push([old[k].tick, old[k].tick + e.actualDuration.ticks]);
        if (e.type !== Element.CHORD) {
            continue;
        }
        var ls = lyricList(e);
        for (var j = 0; j < ls.length; j++) {
            (lyr[old[k].tick] = lyr[old[k].tick] || []).push({
                text: ls[j].text, syl: ls[j].syllabic, verse: ls[j].verse, placement: ls[j].placement });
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
                if (!lostLyric(Number(lt), lyr[lt][u])) {
                    continue;
                }
                res.lyricsDropped.push("\"" + lyr[lt][u].text + "\" at " + who(res) + where(parseInt(lt)));
            }
        }
    }
    for (var at in arts) {
        if (!placed[at]) {
            res.artsDropped.push(who(res) + where(Number(at)));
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
    return { role: "", rewritten: 0, skipped: [], lyricsKept: 0, lyricsDropped: [], artsDropped: [], tiesAdded: 0, tiesRemoved: 0,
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
    for (var a = 0; a < res.artsDropped.length; a++) {
        log("WARN  The articulation at " + res.artsDropped[a] + " lost its note. Re-add it by hand.");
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

// Bring the CantAI lyrics in line with the plan (computed from the original
// staves), without undoing your hand edits: a lyric still equal to what the
// plugin last wrote gets refreshed, and one you changed by hand is left alone.
// rewritten[role] = {measure: true} for measures whose notes were just copied.
function syncCantaiLyrics(staves, plan, rewritten, record, mode) {
    var st = { added: 0, changed: 0, removed: 0, kept: [], blocked: [], undone: [], noRecord: 0 };
    var confirmed = record.confirm && record.confirm.mode === mode && Date.now() < record.confirm.until
                    ? record.confirm.lyrics || [] : [];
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
            var c = curScore.newCursor();
            c.track = staves[r] * 4;
            c.rewind(0);
            while (c.segment) {
                var e = c.element;
                var t = c.tick;
                if (e && e.type === Element.CHORD && (t in want)) {
                    var target = want[t];
                    var now = firstLyric(e);
                    var was = recordedLyric(record, r, t);
                    var what = decideLyric(now, target, was, record.oldLyrics[r][t], !!record.lyrics,
                                           !!rewritten[r][measureIndexOf(t)]);
                    var texts = "\"" + (now ? now.text : "") + "\" (original: \"" + (target ? target.text : "") + "\")";
                    var item = roles[r] + " " + where(t) + ": " + texts;
                    if (confirmed.indexOf(item) >= 0 && what !== "same") {
                        what = "apply";
                    }
                    if (what === "apply") {
                        rememberLyric(record, r, t, now);
                        setChordLyric(c, e, target, st);
                    } else if (what === "keep") {
                        st.kept.push(roles[r] + " " + where(t) + " \"" + (now ? now.text : "") + "\"");
                        // The original's lyric changed since last time, but your
                        // CantAI edit stayed: worth pointing out once.
                        if (!sameLyric(target, was)) {
                            st.blocked.push(item);
                        }
                    } else if (what === "undone") {
                        st.undone.push(item);
                        delete record.oldLyrics[r][t];     // ask once, then treat it as a hand edit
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
    record.lyrics = plannedLyrics(plan);
    return st;
}

function recordedLyric(record, role, tick) {
    var saved = record.lyrics ? record.lyrics[role][tick] : null;
    return saved ? { text: saved[0], syl: saved[1] } : null;
}
function rememberLyric(record, role, tick, lyric) {
    var old = record.oldLyrics[role][tick] || [];
    record.oldLyrics[role][tick] = old.concat([lyric ? [String(lyric.text), lyric.syl || 0] : null]).slice(-5);
}

// now: lyric on the CantAI chord; target: what the plan says; was: what the
// plugin wrote last time; old: what earlier runs replaced; isNew: the notes
// were just copied. Returns "same", "apply", "keep" (a hand edit), "undone"
// (back to a lyric an earlier run replaced) or "noRecord".
function decideLyric(now, target, was, old, hasRecord, isNew) {
    if (sameLyric(now, target)) {
        return "same";
    }
    if (!hasRecord) {
        return isNew && !now ? "apply" : "noRecord";
    }
    if (sameLyric(now, was)) {
        return "apply";
    }
    for (var i = 0; old && i < old.length; i++) {
        // Notes you just retyped have no lyric yet either; that isn't an undo.
        if ((now || !isNew) && sameLyric(now, old[i] ? { text: old[i][0], syl: old[i][1] } : null)) {
            return "undone";
        }
    }
    return "keep";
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
    if (st.undone.length > 0) {
        var u = st.undone.slice(0, 4);
        addAttention("It looks like an earlier update was undone, so I left these CantAI lyrics alone:\n    " + u.join("\n    ")
                     + (st.undone.length > u.length ? "\n    and " + (st.undone.length - u.length) + " more" : ""));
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

// A measure that can't be copied note for note.
function hasNestedTuplet(at, mi) {
    var items = itemsInRange(at.staff, at.voice, measures[mi].start, measures[mi].end);
    return items.some(function (it) { return !!it.el.tuplet && !!it.el.tuplet.tuplet; });
}

// The two sides of one part. side: "original" or "cantai".
function partOn(side, role, staves) {
    return side === "cantai" ? { staff: staves[role], voice: 0 } : { staff: srcStaff[role], voice: srcVoice[role] };
}

// Which measures of a part to copy, leave alone, skip or ask about.
function planPart(role, from, to, fromSide, record) {
    var toSide = fromSide === "cantai" ? "original" : "cantai";
    var a = measureStates(from), b = measureStates(to);
    var out = { copy: [], leave: [], nested: [], ask: [], before: b };
    for (var i = 0; i < measures.length; i++) {
        if (a[i].full === b[i].full) {
            continue;
        }
        var what = decideMeasure(a[i], b[i], record.notes ? record.notes[role][i] : null,
                                 record.replaced[fromSide][role][i], record.replaced[toSide][role][i]);
        if (what === "empty" && toSide === "cantai") {
            what = "copy";
        }
        if (what === "leave") {
            out.leave.push(i);
            continue;
        }
        if (!sameRhythm(from, to, i)) {
            if (hasNestedTuplet(from, i)) {
                out.nested.push(i);
                continue;
            }
            if (what === "copy" && toSide === "original" && hasOtherMarkings(to, i)) {
                what = "markings";
            }
        }
        if (what === "copy") {
            out.copy.push(i);
        } else {
            out.ask.push({ role: role, measure: i, reason: what, state: a[i].full + b[i].full });
        }
    }
    return out;
}

// mode "toCantai" copies the original's changes to the CantAI staves, and
// "toOriginal" copies the other way.
function runUpdate(mode) {
    var fromSide = mode === "toCantai" ? "original" : "cantai";
    var toSide = mode === "toCantai" ? "cantai" : "original";
    log(mode === "toCantai" ? "== Sync original -> CantAI staves ==" : "== Sync CantAI staves -> original ==");
    if (!requireApi()) {
        return;
    }
    var staves = findCantai();
    if (!staves) {
        log("FAIL  No CantAI staves in this score. Run Build staves (Plugins > CantAI) first.");
        return;
    }
    var record = loadSyncRecord();
    var wrongStaves = sourceStaffProblem(staves, record);
    if (wrongStaves) {
        log("FAIL  " + wrongStaves + " Nothing was changed. Put the original back on the top two staves, or run Build staves again.");
        return;
    }
    for (var v = 0; v < 4; v++) {
        if (chordCount(staves[v], 1) > 0) {
            log("FAIL  CantAI " + roles[v] + " has notes in voice 2, so its build may have been partly undone. "
                + "Nothing was changed. Run Build staves again.");
            return;
        }
    }

    var plans = [], asks = [];
    for (var r = 0; r < 4; r++) {
        plans.push(planPart(r, partOn(fromSide, r, staves), partOn(toSide, r, staves), fromSide, record));
        asks = asks.concat(plans[r].ask);
    }
    if (asks.length > 0 && isConfirmed(record, mode, JSON.stringify(asks))) {
        log("INFO  Second run: going ahead with the measures the last run asked about.");
        for (var c = 0; c < asks.length; c++) {
            plans[asks[c].role].copy.push(asks[c].measure);
        }
        for (var o = 0; o < 4; o++) {
            plans[o].copy.sort(function (x, y) { return x - y; });
        }
        asks = [];
    }

    var res = newResult();
    var changes = [], rewritten = [];
    for (var w = 0; w < 4; w++) {
        var copy = plans[w].copy;
        changes.push(copy);
        rewritten.push({});
        for (var i = 0; i < copy.length; i++) {
            rewritten[w][copy[i]] = true;
        }
        log(roles[w] + ": " + (copy.length === 0 ? "no notes to copy" : "copying notes in " + measureList(copy)));
        res.role = (toSide === "cantai" ? "CantAI " : "") + roles[w];
        for (var n = 0; n < plans[w].nested.length; n++) {
            res.skipped.push(who(res) + "m. " + (plans[w].nested[n] + 1) + " (a tuplet inside a tuplet)");
        }
        if (!writeVoiceMeasures(partOn(fromSide, w, staves), partOn(toSide, w, staves), copy,
                                lostLyricTest(toSide, record, w), res)) {
            return;
        }
    }
    reportWriteResult(res);
    reportAsks(asks);
    reportLeft(plans, mode);
    recordNotes(record, staves, plans, asks, toSide);

    // New notes on the CantAI staves may need lyrics too, so both updates
    // refresh them.
    var plan = computePlan(originalSources());
    var st = syncCantaiLyrics(staves, plan, rewritten, record, mode);
    reportLyricSync(st);

    var askedLyrics = st ? st.undone : [];
    record.confirm = null;
    if (asks.length > 0 || askedLyrics.length > 0) {
        askToConfirm(record, mode, asksNow(asks, fromSide, toSide, staves));
        record.confirm.lyrics = askedLyrics;
    }
    saveSyncRecord(record);

    var left = asks.length > 0 || askedLyrics.length > 0 || res.skipped.length > 0
               || plans.some(function (p) { return p.leave.length > 0; });
    summarizeUpdate(mode, changeSentences(changes), lyricChanges(st), left);
    if (record.confirm) {
        addNote("To replace what I left alone, run " + title + " again within " + confirmMinutes + " minutes.");
    }
    reportSilents(plan);
}

// Lyrics on the original always matter. On a CantAI staff only your own do;
// the plugin writes the others again.
function lostLyricTest(toSide, record, role) {
    return function (tick, lyric) {
        return toSide === "original" || (!!record.lyrics && !sameLyric(lyric, recordedLyric(record, role, tick)));
    };
}

// The asks as the score stands after this run, which is how the next run
// finds it.
function asksNow(asks, fromSide, toSide, staves) {
    var states = [];
    return JSON.stringify(asks.map(function (ask) {
        var r = ask.role;
        states[r] = states[r] || [measureStates(partOn(fromSide, r, staves)), measureStates(partOn(toSide, r, staves))];
        return { role: r, measure: ask.measure, reason: ask.reason,
                 state: states[r][0][ask.measure].full + states[r][1][ask.measure].full };
    }));
}

function reportLeft(plans, mode) {
    var items = [];
    for (var r = 0; r < 4; r++) {
        for (var i = 0; i < plans[r].leave.length; i++) {
            items.push({ role: r, measure: plans[r].leave[i] });
        }
    }
    if (items.length > 0) {
        log("WARN  " + (mode === "toCantai" ? "Changed only on the CantAI staves: " : "Changed only in the original: ")
            + placesText(items) + ". This update leaves those as they are; the other update copies them.");
    }
}

// Checks the copied measures, and notes what both sides hold now.
function recordNotes(record, staves, plans, asks, toSide) {
    var notes = [];
    for (var r = 0; r < 4; r++) {
        var a = measureStates(partOn("original", r, staves)), b = measureStates(partOn("cantai", r, staves));
        var row = [], wrong = [], untouched = {};
        plans[r].leave.concat(plans[r].nested).forEach(function (i) { untouched[i] = true; });
        asks.forEach(function (ask) { untouched[ask.measure] = untouched[ask.measure] || ask.role === r; });
        for (var i = 0; i < measures.length; i++) {
            var same = a[i].full === b[i].full;
            var last = record.notes ? record.notes[r][i] : null;
            var target = toSide === "cantai" ? b[i] : a[i];
            if (same) {
                last = [a[i].full, a[i].bare];
            } else if (last && plans[r].before[i].full === last[0]) {
                // Copying the next measure can drop a tie or slur from this
                // one. That isn't a change of yours.
                last = [target.full, target.bare];
            }
            row.push(last);
            if (plans[r].copy.indexOf(i) >= 0) {
                var old = record.replaced[toSide][r];
                old[i] = (old[i] || []).concat([plans[r].before[i].full]).slice(-5);
            }
            if (!same && !untouched[i]) {
                wrong.push(i);
            }
        }
        notes.push(row);
        check(wrong.length === 0, roles[r] + " matches everywhere else",
              wrong.length === 0 ? "copied " + plans[r].copy.length + " measures" : "still different: " + measureList(wrong),
              "CantAI " + roles[r] + " still differs from the original in " + measureList(wrong) + ".");
    }
    record.notes = notes;
    record.layout = measureLayout();
    record.source = sourceParts();
}

function summarizeUpdate(mode, sentences, lyricCount, left) {
    if (sentences.length > 0) {
        headline = mode === "toCantai" ? "CantAI staves updated" : "Original updated";
    } else if (lyricCount > 0) {
        headline = "CantAI lyrics updated";
    } else {
        headline = left ? "Nothing copied" : "Already in sync";
    }
    for (var k = 0; k < sentences.length; k++) {
        addNote(sentences[k]);
    }
    if (lyricCount > 0) {
        addNote("Updated " + lyricCount + " CantAI lyric" + (lyricCount === 1 ? "" : "s") + ".");
    }
    if (sentences.length === 0 && lyricCount === 0 && !left) {
        addNote("The CantAI staves and the original already match.");
    }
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
    runReport.show(headline, notes, attention, problems, report);
}

// mode: "build", "toCantai", "toOriginal" or "toggle"
function run(mode) {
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
        } else {
            runUpdate(mode);
        }
    } catch (e) {
        log("ERROR  Unexpected error: " + e + (e.lineNumber ? " (line " + e.lineNumber + ")" : ""));
    }
    curScore.selection.clear();
    showReport(true);
}
