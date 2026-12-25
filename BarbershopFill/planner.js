.pragma library

// Pure planning logic for BarbershopFill.qml. No MuseScore API calls here:
// the QML side reads the score into plain objects, this file decides what to
// write, and the QML side carries it out.
//
// A "cr" (chord/rest) object looks like:
//   { tick, end, isChord, dn, dd, tieFwd, beamMode,
//     tuplet: null | { key, an, nn, durN, durD, count, nested } }
// tick/end are absolute ticks, dn/dd the nominal duration (e.g. 1/8 inside a
// triplet), tuplet.key the tick of the tuplet's first element.

// The first role in this list that has notes in a measure supplies the rhythm.
var ROLE_ORDER = ["lead", "bass", "tenor", "bari"];

// Placeholder notes: one letter per part, adjusted to the key signature so
// they never carry accidentals. Sounding pitch; these sit inside a
// treble-8vb staff (tenor D, lead A) and a bass staff (bari G, bass C).
var PLACEHOLDERS = {
    tenor: { letter: "A", octave: 4 },
    lead:  { letter: "A", octave: 3 },
    bari:  { letter: "G", octave: 3 },
    bass:  { letter: "C", octave: 3 }
};

var LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
var SHARP_ORDER = "FCGDAEB";
var FLAT_ORDER = "BEADGCF";

function makeRoles(topStaff, bottomStaff) {
    return {
        tenor: { name: "tenor", track: topStaff * 4 + 0 },
        lead:  { name: "lead",  track: topStaff * 4 + 1 },
        bari:  { name: "bari",  track: bottomStaff * 4 + 0 },
        bass:  { name: "bass",  track: bottomStaff * 4 + 1 }
    };
}

// Top staff of the pair: the first selected staff, unless that is the last
// staff in the score, in which case the pair is the last two staves.
function pickStaves(startStaff, nstaves) {
    if (nstaves < 2) {
        return null;
    }
    var top = Math.max(0, Math.min(startStaff, nstaves - 2));
    return [top, top + 1];
}

function placeholderPitch(roleName, keySig) {
    var p = PLACEHOLDERS[roleName];
    var pitch = 12 * (p.octave + 1) + LETTER_PC[p.letter];
    if (keySig > 0 && SHARP_ORDER.indexOf(p.letter) < keySig) {
        pitch += 1;
    } else if (keySig < 0 && FLAT_ORDER.indexOf(p.letter) < -keySig) {
        pitch -= 1;
    }
    return pitch;
}

function gcd(a, b) {
    a = Math.abs(a);
    b = Math.abs(b);
    while (b) {
        var t = b;
        b = a % b;
        a = t;
    }
    return a;
}

function isPowerOfTwo(n) {
    return n > 0 && (n & (n - 1)) === 0;
}

// True if n/d can be written as a single note value (with up to 4 dots).
// Cursor.setDuration silently turns anything else into a quarter note.
function isValidDuration(n, d) {
    if (!(n > 0) || !(d > 0)) {
        return false;
    }
    var g = gcd(n, d);
    n = n / g;
    d = d / g;
    if (!isPowerOfTwo(d)) {
        return false;
    }
    while (n % 2 === 0) {
        n = n / 2;
    }
    return n <= 31 && isPowerOfTwo(n + 1);
}

// Source chords/rests that start inside [a, b), minus any tuplet that is
// nested or only partly inside the range (it can't be rebuilt faithfully).
// left.tuplet is set when there was one.
function prepareSource(crs, a, b, left) {
    var inRange = [];
    var seen = {};
    var bad = {};
    var i, cr;
    for (i = 0; i < crs.length; i++) {
        cr = crs[i];
        if (cr.tick < a || cr.tick >= b) {
            continue;
        }
        inRange.push(cr);
        if (cr.tuplet) {
            if (cr.tuplet.nested) {
                bad[cr.tuplet.key] = true;
            }
            seen[cr.tuplet.key] = (seen[cr.tuplet.key] || 0) + 1;
        }
    }
    var out = [];
    for (i = 0; i < inRange.length; i++) {
        cr = inRange[i];
        if (cr.tuplet) {
            var k = cr.tuplet.key;
            if (bad[k] || seen[k] !== cr.tuplet.count || cr.tuplet.key < a) {
                left.tuplet = true;
                continue;
            }
        }
        out.push({
            tick: cr.tick,
            end: cr.end,
            isChord: cr.isChord,
            dn: cr.dn,
            dd: cr.dd,
            tieFwd: cr.tieFwd,
            beamMode: cr.beamMode,
            tuplet: cr.tuplet,
            tupletStart: !!cr.tuplet && cr.tick === cr.tuplet.key
        });
    }
    return out;
}

function hasChord(list) {
    for (var i = 0; i < list.length; i++) {
        if (list[i].isChord) {
            return true;
        }
    }
    return false;
}

function hasChordOverlapping(crs, start, end) {
    for (var i = 0; i < crs.length; i++) {
        var cr = crs[i];
        if (cr.isChord && cr.tick < end && cr.end > start) {
            return true;
        }
    }
    return false;
}

// meas: { number, a, b, tracks: { <track>: [cr, ...] } }  (all crs in the
// measure for each track, not only those inside [a, b)).
// Returns { source, writes: [{ target, sourceTrack, crs }], skipped: [role
// names], tuplet: true if one was left out }.
function planMeasure(meas, roles) {
    var src = null;
    var srcList = null;
    var left = { tuplet: false };
    var i, name;
    for (i = 0; i < ROLE_ORDER.length; i++) {
        name = ROLE_ORDER[i];
        var list = prepareSource(meas.tracks[roles[name].track] || [], meas.a, meas.b, left);
        if (hasChord(list)) {
            src = roles[name];
            srcList = list;
            break;
        }
    }
    var result = { source: src ? src.name : null, writes: [], skipped: [], tuplet: left.tuplet };
    if (!src) {
        return result;
    }
    var spanStart = srcList[0].tick;
    var spanEnd = srcList[srcList.length - 1].end;
    for (i = 0; i < ROLE_ORDER.length; i++) {
        name = ROLE_ORDER[i];
        if (name === src.name) {
            continue;
        }
        var tgt = roles[name];
        if (hasChordOverlapping(meas.tracks[tgt.track] || [], spanStart, spanEnd)) {
            result.skipped.push(name);
        } else {
            result.writes.push({ target: tgt, sourceTrack: src.track, crs: srcList });
        }
    }
    return result;
}

// What the run left out, one line per kind of thing, for the message window.
// failed: numbers of the measures where a tuplet couldn't be built.
function leftOut(plans, failed) {
    var lines = [];
    var tuplets = failed.slice();
    ["tenor", "lead", "bari", "bass"].forEach(function (name) {
        var had = plans.filter(function (p) { return p.skipped.indexOf(name) >= 0; });
        if (had.length > 0) {
            lines.push(name.charAt(0).toUpperCase() + name.slice(1) + " already has notes in "
                + measureList(had.map(function (p) { return p.measure; })) + ".");
        }
    });
    plans.forEach(function (p) { if (p.tuplet) tuplets.push(p.measure); });
    if (tuplets.length > 0) {
        lines.push("A tuplet couldn't be copied in " + measureList(tuplets) + ".");
    }
    return lines;
}

// [3, 1, 2, 7] -> "mm. 1-3, 7"
function measureList(numbers) {
    var sorted = numbers.slice().sort(function (x, y) { return x - y; });
    var parts = [];
    for (var i = 0; i < sorted.length; i++) {
        var from = sorted[i];
        while (i + 1 < sorted.length && sorted[i + 1] <= sorted[i] + 1) {
            i++;
        }
        parts.push(from === sorted[i] ? "" + from : from + "-" + sorted[i]);
    }
    return (sorted[0] === sorted[sorted.length - 1] ? "m. " : "mm. ") + parts.join(", ");
}

function key(track, tick) {
    return track + ":" + tick;
}

// Keep only ties whose two ends are notes this run wrote with the same
// placeholder pitch, and where MuseScore's tie search won't grab a note in a
// lower-numbered voice on the same staff first (it scans voices in order and
// ties to the first matching pitch).
// pitchesAt(track, tick) -> array of note pitches of the chord there, or [].
function filterTies(ties, written, pitchesAt) {
    var out = [];
    for (var i = 0; i < ties.length; i++) {
        var t = ties[i];
        var p1 = written[key(t.track, t.tick)];
        var p2 = written[key(t.track, t.endTick)];
        if (p1 === undefined || p2 === undefined || p1 !== p2) {
            continue;
        }
        if (pitchesAt(t.track, t.tick).indexOf(p1) < 0 || pitchesAt(t.track, t.endTick).indexOf(p2) < 0) {
            continue;
        }
        var conflict = false;
        for (var tr = t.track - (t.track % 4); tr < t.track; tr++) {
            if (pitchesAt(tr, t.endTick).indexOf(p2) >= 0) {
                conflict = true;
                break;
            }
        }
        if (!conflict) {
            out.push(t);
        }
    }
    return out;
}
