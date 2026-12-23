//=============================================================================
//  Barbershop: Fill Harmony Rhythm
//
//  For a two-staff barbershop layout:
//    top staff    voice 1 = Tenor,  voice 2 = Lead
//    bottom staff voice 1 = Bari,   voice 2 = Bass
//
//  Copies the rhythm of the Lead (top staff, voice 2) into the other three
//  parts as placeholder notes, so the harmonies can be typed in with
//  Re-pitch mode (Ctrl+Shift+I). Rests, dots, tuplets, beaming and ties are
//  copied. Ties matter: Re-pitch treats a tied chain as one note.
//
//  Measure by measure, if the Lead has nothing entered, the first entered
//  part in the order Bass, Tenor, Bari supplies the rhythm instead.
//
//  A part that already has notes where the rhythm would go is left alone,
//  so running it twice, or over measures you've partly finished, is safe.
//
//  Scope: the range selection; the measures containing the selected items
//  for a list selection; the whole score if nothing is selected.
//  The staff pair is the first selected staff and the one below it.
//
//  Placeholder letters and octaves are set in planner.js (PLACEHOLDERS).
//=============================================================================

import QtQuick 2.0
import MuseScore 3.0
import "planner.js" as Planner

MuseScore {
    title: "Make it homorhythmic"
    description: "Copies the Lead's rhythm (top staff, voice 2) into Tenor, Bari and Bass as placeholder notes for Re-pitch mode. Falls back to another entered part when the Lead is empty."
    version: "1.0"
    categoryCode: "composing-arranging-tools"
    requiresScore: true

    function measureOf(el) {
        var p = el;
        while (p && p.type != Element.MEASURE) {
            p = p.parent;
        }
        return p;
    }

    function measureEnd(m, scoreEnd) {
        var n = m.nextMeasure;
        return n ? n.firstSegment.tick : scoreEnd;
    }

    // What to process, and how to put the selection back afterwards.
    function readRange() {
        var sel = curScore.selection;
        var scoreEnd = curScore.lastSegment.tick;

        if (sel.isRange && sel.startSegment) {
            return {
                start: sel.startSegment.tick,
                end: sel.endSegment ? sel.endSegment.tick : scoreEnd,
                startStaff: sel.startStaff,
                endStaff: sel.endStaff,
                restore: true,
                restoreEnd: sel.endSegment ? sel.endSegment.tick : scoreEnd + 1
            };
        }

        var start = -1, end = -1, minStaff = -1, maxStaff = -1;
        for (var i = 0; i < sel.elements.length; i++) {
            var el = sel.elements[i];
            var m = measureOf(el);
            if (!m) {
                continue;
            }
            var ms = m.firstSegment.tick;
            var me = measureEnd(m, scoreEnd);
            if (start < 0 || ms < start) start = ms;
            if (me > end) end = me;
            if (minStaff < 0 || el.staffIdx < minStaff) minStaff = el.staffIdx;
            if (el.staffIdx > maxStaff) maxStaff = el.staffIdx;
        }
        if (start >= 0) {
            return {
                start: start,
                end: end,
                startStaff: minStaff,
                endStaff: maxStaff + 1,
                restore: true,
                restoreEnd: end >= scoreEnd ? scoreEnd + 1 : end
            };
        }

        return { start: 0, end: scoreEnd, startStaff: 0, endStaff: curScore.nstaves, restore: false };
    }

    function readChordRest(seg, el) {
        var isChord = el.type == Element.CHORD;
        var tieFwd = false;
        if (isChord) {
            for (var i = 0; i < el.notes.length; i++) {
                if (el.notes[i].tieForward) {
                    tieFwd = true;
                    break;
                }
            }
        }
        var tup = null;
        var t = el.tuplet;
        if (t) {
            var first = t.elements.length ? t.elements[0] : null;
            var nested = !!t.tuplet || !first || first.type == Element.TUPLET;
            tup = {
                key: nested ? -1 : first.parent.tick,
                an: t.actualNotes,
                nn: t.normalNotes,
                durN: t.duration.numerator,
                durD: t.duration.denominator,
                count: t.elements.length,
                nested: nested
            };
        }
        return {
            tick: seg.tick,
            end: seg.tick + el.actualDuration.ticks,
            isChord: isChord,
            dn: el.duration.numerator,
            dd: el.duration.denominator,
            tieFwd: tieFwd,
            beamMode: el.beamMode,
            tuplet: tup
        };
    }

    // Plain-data snapshot of one measure for the four part tracks.
    function readMeasure(m, number, a, b, tracks) {
        var meas = { number: number, a: a, b: b, tracks: {} };
        for (var t = 0; t < tracks.length; t++) {
            meas.tracks[tracks[t]] = [];
        }
        for (var seg = m.firstSegment; seg; seg = seg.nextInMeasure) {
            if (seg.segmentType != Segment.ChordRest) {
                continue;
            }
            for (t = 0; t < tracks.length; t++) {
                var el = seg.elementAt(tracks[t]);
                if (el && (el.type == Element.CHORD || el.type == Element.REST)) {
                    meas.tracks[tracks[t]].push(readChordRest(seg, el));
                }
            }
        }
        return meas;
    }

    // Put the cursor on `tick` in the target voice. Positioning goes through
    // the source voice, which always has an element at the ticks we copy;
    // rewinding directly in an empty voice would jump ahead to its next note.
    function moveTo(c, srcTrack, tgtTrack, tick) {
        c.track = srcTrack;
        c.rewindToTick(tick);
        c.track = tgtTrack;
        return !!c.segment && c.tick == tick;
    }

    function chordAt(track, tick) {
        var c = curScore.newCursor();
        c.track = track;
        c.rewindToTick(tick);
        if (!c.segment || c.tick != tick) {
            return null;
        }
        var el = c.element;
        return (el && el.type == Element.CHORD) ? el : null;
    }

    function pitchesAt(track, tick) {
        var ch = chordAt(track, tick);
        var out = [];
        if (ch) {
            for (var i = 0; i < ch.notes.length; i++) {
                out.push(ch.notes[i].pitch);
            }
        }
        return out;
    }

    function makeTuplet(c, op, cr, pitch) {
        var t = cr.tuplet;
        var tgt = op.target.track;
        if (!moveTo(c, op.sourceTrack, tgt, cr.tick)) {
            return false;
        }
        if (!c.element) {
            // Nothing starts here in the target (it's inside a longer rest),
            // so drop in a note to turn into the tuplet.
            if (!Planner.isValidDuration(t.durN, t.durD)) {
                return false;
            }
            c.setDuration(t.durN, t.durD);
            c.addNote(pitch);
            if (!moveTo(c, op.sourceTrack, tgt, cr.tick)) {
                return false;
            }
        }
        c.addTuplet(fraction(t.an, t.nn), fraction(t.durN, t.durD));
        if (!moveTo(c, op.sourceTrack, tgt, cr.tick)) {
            return false;
        }
        return !!(c.element && c.element.tuplet);
    }

    function executeWrite(op, written, ties, report) {
        var c = curScore.newCursor();
        var tgt = op.target.track;
        if (!moveTo(c, op.sourceTrack, tgt, op.crs[0].tick)) {
            return;
        }
        var pitch = Planner.placeholderPitch(op.target.name, c.keySignature);
        var tupletOk = {};

        for (var i = 0; i < op.crs.length; i++) {
            var cr = op.crs[i];
            if (cr.tuplet && cr.tupletStart) {
                tupletOk[cr.tuplet.key] = makeTuplet(c, op, cr, pitch);
                if (!tupletOk[cr.tuplet.key]) {
                    report.push("m. " + op.measure + " " + op.target.name + ": couldn't build a tuplet");
                }
            }
            if (cr.tuplet && !tupletOk[cr.tuplet.key]) {
                continue;
            }
            if (!Planner.isValidDuration(cr.dn, cr.dd) || !moveTo(c, op.sourceTrack, tgt, cr.tick)) {
                continue;
            }
            c.setDuration(cr.dn, cr.dd);
            if (cr.isChord) {
                c.addNote(pitch);
                written[Planner.key(tgt, cr.tick)] = pitch;
                if (cr.tieFwd) {
                    ties.push({ track: tgt, tick: cr.tick, endTick: cr.end });
                }
                if (cr.beamMode !== undefined && moveTo(c, op.sourceTrack, tgt, cr.tick) && c.element) {
                    c.element.beamMode = cr.beamMode;
                }
            } else if (c.element) {
                // With no element here the target already has a rest
                // covering this spot; the next note will split it.
                c.addRest();
            }
        }
    }

    function applyTies(ties, written) {
        var keep = Planner.filterTies(ties, written, pitchesAt);
        var notes = [];
        for (var i = 0; i < keep.length; i++) {
            var ch = chordAt(keep[i].track, keep[i].tick);
            if (ch && ch.notes.length) {
                notes.push(ch.notes[0]);
            }
        }
        if (!notes.length) {
            return 0;
        }
        curScore.selection.clear();
        for (i = 0; i < notes.length; i++) {
            curScore.selection.select(notes[i], true);
        }
        // Outside note input mode, "tie" ties each selected note to the next
        // note of the same pitch in its voice.
        cmd("tie");
        return notes.length;
    }

    onRun: {
        if (!curScore) {
            quit();
            return;
        }

        var range = readRange();
        var staves = Planner.pickStaves(range.startStaff, curScore.nstaves);
        if (!staves) {
            console.log("Barbershop fill: needs a score with at least two staves.");
            quit();
            return;
        }
        var roles = Planner.makeRoles(staves[0], staves[1]);
        var tracks = [roles.tenor.track, roles.lead.track, roles.bari.track, roles.bass.track];

        // Snapshot first, then write, so every decision is based on what was
        // in the score before the plugin touched it.
        var scoreEnd = curScore.lastSegment.tick;
        var plans = [];
        var number = 0;
        for (var m = curScore.firstMeasure; m; m = m.nextMeasure) {
            number++;
            var ms = m.firstSegment.tick;
            var me = measureEnd(m, scoreEnd);
            if (me <= range.start) {
                continue;
            }
            if (ms >= range.end) {
                break;
            }
            var meas = readMeasure(m, number, Math.max(ms, range.start), Math.min(me, range.end), tracks);
            var plan = Planner.planMeasure(meas, roles);
            plan.measure = meas.number;
            plans.push(plan);
        }

        // The "tie" command behaves differently in note input mode, so leave it.
        cmd("escape");

        try {
            curScore.startCmd("Fill harmony rhythm");
        } catch (e) {
            curScore.startCmd();
        }

        var written = {};
        var ties = [];
        var report = [];
        try {
            for (var p = 0; p < plans.length; p++) {
                if (plans[p].skipped.length) {
                    report.push("m. " + plans[p].measure + ": left " + plans[p].skipped.join(", ") + " alone (already has notes)");
                }
                for (var w = 0; w < plans[p].writes.length; w++) {
                    var op = plans[p].writes[w];
                    op.measure = plans[p].measure;
                    executeWrite(op, written, ties, report);
                }
            }
            var tied = applyTies(ties, written);
            curScore.endCmd();
            console.log("Barbershop fill: " + Object.keys(written).length + " notes, " + tied + " ties");
        } catch (err) {
            curScore.endCmd(true);
            console.log("Barbershop fill failed, changes rolled back: " + err);
        }
        for (var r = 0; r < report.length; r++) {
            console.log("Barbershop fill: " + report[r]);
        }

        curScore.selection.clear();
        if (range.restore) {
            curScore.selection.selectRange(range.start, range.restoreEnd, range.startStaff, range.endStaff);
        }
        quit();
    }
}
