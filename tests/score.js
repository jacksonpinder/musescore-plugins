// A stand-in for the parts of MuseScore's plugin API that the CantAI plugins
// use, so they can be tested without MuseScore. It follows the 4.7.8 source
// for what matters here: a removed chord becomes a rest, "tie" is a toggle,
// startCmd/endCmd make one undo step, and score properties (metaTag) are not
// part of undo. load() makes a score from plain data and dump() reads it back.

var Element = {
    NOTE: 1,
    CHORD: 2,
    REST: 3,
    LYRICS: 4,
    TIE: 5,
    SLUR: 6,
    ARTICULATION: 7,
    TUPLET: 8,
    MEASURE: 9,
    KEYSIG: 10,
    TEMPO_TEXT: 11,
    SEGMENT: 12,
    BAR_LINE: 13,
    DYNAMIC: 14
};
var Segment = { ChordRest: 1, KeySig: 2 };
var Placement = { ABOVE: 0, BELOW: 1 };
var division = 480;

var state; // everything undo brings back
var tags; // score properties
var undoSteps, openStep, clipboard, nextId, selected;
var removed = {}; // tuplets taken out of the score; a plugin may still hold a reference
var curScore = null;

function gcd(a, b) {
    return b ? gcd(b, a % b) : a;
}
function reduced(n, d) {
    var g = gcd(n, d) || 1;
    return { numerator: n / g, denominator: d / g, ticks: Math.round((1920 * n) / d) };
}
function fraction(n, d) {
    return { numerator: n, denominator: d, ticks: Math.round((1920 * n) / d) };
}
function id() {
    return ++nextId;
}

// Model
function itemsOn(tr) {
    return state.tracks[tr] || (state.tracks[tr] = []);
}
function itemAt(tr, tick) {
    return itemsOn(tr).filter((c) => c.tick === tick)[0] || null;
}
function itemById(i) {
    for (var t in state.tracks) {
        var a = state.tracks[t];
        for (var k = 0; k < a.length; k++) if (a[k].id === i) return a[k];
    }
    return null;
}
function sortTrack(tr) {
    itemsOn(tr).sort((a, b) => a.tick - b.tick);
}
function measureAt(tick) {
    for (var i = 0; i < state.measures.length; i++) {
        var m = state.measures[i];
        if (tick >= m.tick && tick < m.tick + m.len) return m;
    }
    return null;
}
function newItem(tr, tick, len, dn, dd, pitches, tup) {
    return {
        id: id(),
        track: tr,
        tick: tick,
        len: len,
        dn: dn,
        dd: dd,
        tup: tup || 0,
        beamMode: 0,
        notes: (pitches || []).map(newNote),
        lyrics: [],
        arts: [],
        grace: 0,
        extra: ""
    };
}
function newNote(p) {
    return { id: id(), pitch: p, tpc1: 14, tpc2: 14, tie: false, extra: "" };
}
function itemBefore(c) {
    var a = itemsOn(c.track),
        i = a.indexOf(c);
    return i > 0 ? a[i - 1] : null;
}
function itemAfter(c) {
    var a = itemsOn(c.track),
        i = a.indexOf(c);
    return i >= 0 && i + 1 < a.length ? a[i + 1] : null;
}
function tieTarget(c, n) {
    var x = itemAfter(c);
    if (!x || x.tick !== c.tick + c.len) return null;
    return x.notes.filter((m) => m.pitch === n.pitch)[0] || null;
}
function dropTiesInto(c) {
    var p = itemBefore(c);
    if (p && p.tick + p.len === c.tick)
        p.notes.forEach((n) => {
            n.tie = false;
        });
}
function forget(c) {
    dropTiesInto(c);
    state.slurs = state.slurs.filter((s) => s.a !== c.id && s.b !== c.id);
}
function dropItem(c) {
    if (c.notes.length) forget(c);
    var a = itemsOn(c.track);
    a.splice(a.indexOf(c), 1);
}
function addRests(tr, from, to, gap) {
    while (from < to) {
        var m = measureAt(from),
            room = Math.min(to, m.tick + m.len) - from;
        var size = 1920;
        while (size > room || (from - m.tick) % size) {
            size /= 2;
            if (size < 15) {
                size = room;
                break;
            }
        }
        var r = newItem(tr, from, size, reduced(size, 1920).numerator, reduced(size, 1920).denominator);
        if (gap) r.gap = true;
        itemsOn(tr).push(r);
        from += size;
    }
    sortTrack(tr);
}
function dropTuplet(tid) {
    for (var t in state.tracks)
        itemsOn(t)
            .filter((c) => c.tup === tid)
            .forEach(dropItem);
    removed[tid] = state.tuplets[tid];
    delete state.tuplets[tid];
}
function tupletById(t) {
    return state.tuplets[t] || removed[t];
}
// Score::expandVoice: a gap in a voice is filled with rests before writing there.
function expandVoice(tr, tick) {
    if (itemAt(tr, tick)) return;
    var a = itemsOn(tr),
        m = measureAt(tick),
        from = m.tick,
        to = m.tick + m.len;
    for (var i = 0; i < a.length; i++) {
        var end = a[i].tick + a[i].len;
        if (a[i].tick < tick && end > tick) return;
        if (a[i].tick < tick && end > from) from = end;
        if (a[i].tick > tick && a[i].tick < to) to = a[i].tick;
    }
    var hidden = tr % 4 > 0 && from === m.tick && to === m.tick + m.len;
    addRests(tr, from, tick, hidden);
    addRests(tr, tick, to, hidden);
}
// A rest deleted from voices 2 to 4 stays as a hidden "gap" rest, and goes
// for good once the measure holds nothing else. Voice 1 keeps its rests.
function removeRest(c) {
    if (c.track % 4 === 0) return;
    c.gap = true;
    var m = measureAt(c.tick),
        inBar = itemsOn(c.track).filter((x) => x.tick >= m.tick && x.tick < m.tick + m.len);
    if (inBar.every((x) => x.gap)) state.tracks[c.track] = itemsOn(c.track).filter((x) => inBar.indexOf(x) < 0);
}
function clearSpan(tr, tick, end, keepTup) {
    itemsOn(tr)
        .slice()
        .forEach(function (c) {
            var ce = c.tick + c.len;
            if (ce <= tick || c.tick >= end || state.tracks[tr].indexOf(c) < 0) return;
            if (c.tup && c.tup !== keepTup) {
                var t = state.tuplets[c.tup],
                    ts = t.tick,
                    te = t.tick + t.len;
                dropTuplet(c.tup);
                addRests(tr, ts, Math.min(te, tick) > ts ? tick : ts);
                if (te > end) addRests(tr, end, te);
                return;
            }
            dropItem(c);
            if (c.tick < tick) addRests(tr, c.tick, tick);
            if (ce > end) {
                if (keepTup) {
                    var r = state.tuplets[keepTup];
                    var left = ce - end;
                    var u = newItem(
                        tr,
                        end,
                        left,
                        reduced(left * r.an, 1920 * r.nn).numerator,
                        reduced(left * r.an, 1920 * r.nn).denominator,
                        null,
                        keepTup
                    );
                    itemsOn(tr).push(u);
                } else addRests(tr, end, ce);
            }
        });
    sortTrack(tr);
}
function write(tr, tick, dn, dd, pitches) {
    expandVoice(tr, tick);
    var cur = itemAt(tr, tick),
        tup = cur ? cur.tup : 0,
        len = (1920 * dn) / dd;
    if (tup) {
        var t = state.tuplets[tup];
        len = (len * t.nn) / t.an;
    }
    len = Math.round(len);
    var m = measureAt(tick);
    if (tick + len > m.tick + m.len) throw new Error("stand-in: note crosses a bar line at " + tick);
    clearSpan(tr, tick, tick + len, tup);
    var c = newItem(tr, tick, len, dn, dd, pitches, tup);
    itemsOn(tr).push(c);
    sortTrack(tr);
    return c;
}

// Undo
function snapshot() {
    return JSON.stringify(state);
}
function change(name, fn) {
    if (openStep !== null) {
        fn();
        return;
    }
    var before = snapshot();
    fn();
    if (snapshot() !== before) undoSteps.push({ name: name, state: before });
}
function undo() {
    var u = undoSteps.pop();
    if (u) state = JSON.parse(u.state);
    return !!u;
}

// Wrappers handed to the plugins
function wrapItem(c) {
    if (!c) return null;
    var i = c.id,
        w = {
            _id: i,
            type: c.notes.length ? Element.CHORD : Element.REST,
            track: c.track,
            staffIdx: Math.floor(c.track / 4)
        };
    function o() {
        return itemById(i) || c;
    }
    function g(n, f) {
        Object.defineProperty(w, n, { get: f, enumerable: true });
    }
    g("notes", () => o().notes.map((n) => wrapNote(o(), n)));
    g("lyrics", () => o().lyrics.map((l) => wrapLyric(o(), l)));
    g("graceNotes", () => new Array(o().grace));
    g("articulations", function () {
        return o().arts.map(function (a) {
            return {
                type: Element.ARTICULATION,
                name: a,
                clone: function () {
                    return { type: Element.ARTICULATION, name: a };
                }
            };
        });
    });
    g("duration", () => reduced(o().dn, o().dd));
    g("actualDuration", function () {
        return { ticks: o().len };
    });
    g("fraction", function () {
        return { ticks: o().tick };
    });
    g("tuplet", () => (o().tup ? wrapTuplet(o().tup) : null));
    g("topTuplet", function () {
        var t = o().tup;
        while (t && tupletById(t).parent) t = tupletById(t).parent;
        return t ? wrapTuplet(t) : null;
    });
    g("parent", () => segment(o().tick));
    Object.defineProperty(w, "beamMode", {
        get: () => o().beamMode,
        set: (v) => {
            o().beamMode = v;
        }
    });
    return w;
}
function wrapTuplet(t) {
    var x = tupletById(t);
    return {
        type: Element.TUPLET,
        _tup: t,
        actualNotes: x.an,
        normalNotes: x.nn,
        fraction: { ticks: x.tick },
        duration: reduced(x.dn, x.dd),
        get tuplet() {
            return x.parent ? wrapTuplet(x.parent) : null;
        },
        get elements() {
            var out = [];
            itemsOn(x.track).forEach((c) => {
                if (c.tup === t) out.push(wrapItem(c));
            });
            return out;
        }
    };
}
function wrapNote(c, n) {
    var w = { _note: n.id, type: Element.NOTE, track: c.track, staffIdx: Math.floor(c.track / 4) };
    function o() {
        var k = itemById(c.id) || c;
        return k.notes.filter((m) => m.id === n.id)[0] || n;
    }
    ["pitch", "tpc1", "tpc2"].forEach(function (p) {
        Object.defineProperty(w, p, {
            get: () => o()[p],
            set: (v) => {
                o()[p] = v;
            }
        });
    });
    // extra stands for a fingering, symbol or other mark on the note.
    Object.defineProperty(w, "elements", { get: () => (o().extra ? [o().extra] : []) });
    Object.defineProperty(w, "tieForward", {
        get: function () {
            return o().tie ? { type: Element.TIE, _from: n.id, _cr: c.id } : null;
        }
    });
    Object.defineProperty(w, "tieBack", {
        get: function () {
            var p = itemBefore(itemById(c.id) || c);
            return p && p.tick + p.len === c.tick && p.notes.some((m) => m.tie && m.pitch === o().pitch)
                ? { type: Element.TIE }
                : null;
        }
    });
    Object.defineProperty(w, "parent", { get: () => wrapItem(itemById(c.id) || c) });
    return w;
}
function wrapLyric(c, l) {
    var w = { _lyric: l.id, _cr: c.id, type: Element.LYRICS, track: c.track };
    function o() {
        return (itemById(c.id) || c).lyrics.filter((m) => m.id === l.id)[0] || l;
    }
    Object.defineProperty(w, "lyricTicks", {
        get: function () {
            return { ticks: o().lyricTicks };
        }
    });
    ["text", "syllabic", "verse", "placement"].forEach(function (p) {
        Object.defineProperty(w, p, {
            get: () => o()[p],
            set: (v) => {
                o()[p] = v;
            }
        });
    });
    Object.defineProperty(w, "plainText", { get: () => String(o().text).replace(/<[^>]*>/g, "") });
    Object.defineProperty(w, "parent", { get: () => wrapItem(itemById(c.id) || c) });
    return w;
}
function wrapTempo(t) {
    var w = { _tempo: t.id, type: Element.TEMPO_TEXT, track: 0 };
    function o() {
        return state.tempos.filter((x) => x.id === t.id)[0] || t;
    }
    ["text", "tempo", "visible", "followText"].forEach(function (p) {
        Object.defineProperty(w, p, {
            get: () => o()[p],
            set: (v) => {
                o()[p] = v;
            }
        });
    });
    return w;
}
function allTicks() {
    var s = {};
    for (var t in state.tracks)
        state.tracks[t].forEach((c) => {
            s[c.tick] = 1;
        });
    return Object.keys(s)
        .map(Number)
        .sort((a, b) => a - b);
}
function segment(tick) {
    var ts = allTicks(),
        m = measureAt(tick);
    if (ts.indexOf(tick) < 0) return null;
    return {
        type: Element.SEGMENT,
        tick: tick,
        segmentType: Segment.ChordRest,
        elementAt: (tr) => wrapItem(itemAt(tr, tick)),
        get annotations() {
            return state.tempos.filter((t) => t.tick === tick).map(wrapTempo);
        },
        get parent() {
            return m ? wrapMeasure(state.measures.indexOf(m)) : null;
        },
        get next() {
            var i = ts.indexOf(tick);
            return i + 1 < ts.length ? segment(ts[i + 1]) : null;
        },
        get nextInMeasure() {
            var i = ts.indexOf(tick);
            return i + 1 < ts.length && ts[i + 1] < m.tick + m.len ? segment(ts[i + 1]) : null;
        }
    };
}
function wrapMeasure(i) {
    var m = state.measures[i];
    if (!m) return null;
    return {
        type: Element.MEASURE,
        _measure: i,
        tick: { ticks: m.tick },
        ticks: { ticks: m.len },
        timesigNominal: { numerator: m.num, denominator: m.den },
        get firstSegment() {
            return segment(m.tick);
        },
        get lastSegment() {
            return { tick: m.tick + m.len };
        },
        get nextMeasure() {
            return wrapMeasure(i + 1);
        }
    };
}

// Cursor
function Cursor() {
    this.track = 0;
    this.filter = Segment.ChordRest;
    this._t = null;
    this._dn = 1;
    this._dd = 4;
    this._last = 0;
}
Cursor.prototype = {
    _list: function () {
        if (this.filter === Segment.KeySig)
            return state.keys.filter((k) => k.track === this.track, this).map((k) => k.tick);
        return itemsOn(this.track).map((c) => c.tick);
    },
    _go: function (t) {
        this._t = null;
        var a = this._list();
        for (var i = 0; i < a.length; i++)
            if (a[i] >= t) {
                this._t = a[i];
                return;
            }
    },
    get segment() {
        return this._t === null
            ? null
            : this.filter === Segment.KeySig
              ? { tick: this._t }
              : segment(this._t) || { tick: this._t };
    },
    get tick() {
        return this._t === null ? 0 : this._t;
    },
    get element() {
        if (this._t === null) return null;
        if (this.filter === Segment.KeySig)
            return {
                type: Element.KEYSIG,
                generated: false,
                clone: (function (t) {
                    return function () {
                        return { type: Element.KEYSIG, key: state.keys.filter((k) => k.tick === t)[0].key };
                    };
                })(this._t)
            };
        return wrapItem(itemAt(this.track, this._t));
    },
    get keySignature() {
        var k = 0,
            t = this.tick;
        state.keys.forEach((x) => {
            if (x.track === 0 && x.tick <= t) k = x.key;
        });
        return k;
    },
    rewind: function () {
        this._go(0);
    },
    rewindToTick: function (t) {
        var a = allTicks().filter((x) => x <= t);
        this._go(a.length ? a[a.length - 1] : 0);
    },
    next: function () {
        if (this._t === null) return false;
        this._go(this._t + 1);
        return this._t !== null;
    },
    setDuration: function (n, d) {
        this._dn = n;
        this._dd = d;
    },
    _after: function (c) {
        this._t = c.tick + c.len;
        if (!measureAt(this._t)) this._t = null;
    },
    addNote: function (p, toChord) {
        var self = this;
        change("Add note", function () {
            if (toChord) {
                itemById(self._last).notes.push(newNote(p));
                return;
            }
            var c = write(self.track, self._t, self._dn, self._dd, [p]);
            self._last = c.id;
            self._after(c);
        });
    },
    addRest: function () {
        var self = this;
        change("Add rest", function () {
            self._after(write(self.track, self._t, self._dn, self._dd, []));
        });
    },
    addTuplet: function (ratio, dur) {
        var self = this;
        change("Add tuplet", function () {
            var an = ratio.numerator,
                nn = ratio.denominator,
                len = dur.ticks,
                t = self._t,
                tr = self.track;
            expandVoice(tr, t);
            clearSpan(tr, t, t + len, 0);
            var tid = id();
            state.tuplets[tid] = {
                track: tr,
                tick: t,
                len: len,
                an: an,
                nn: nn,
                dn: dur.numerator,
                dd: dur.denominator,
                parent: 0
            };
            for (var i = 0; i < an; i++) {
                var u = reduced(dur.numerator, dur.denominator * nn);
                itemsOn(tr).push(
                    newItem(
                        tr,
                        t + Math.round((i * len) / an),
                        Math.round(len / an),
                        u.numerator,
                        u.denominator,
                        null,
                        tid
                    )
                );
            }
            sortTrack(tr);
        });
    },
    add: function (e) {
        var self = this;
        change("Add element", function () {
            if (e.type === Element.KEYSIG) {
                state.keys.push({ track: self.track, tick: self._t, key: e.key });
                return;
            }
            if (e.type === Element.TEMPO_TEXT) {
                state.tempos.push(e._data);
                e._data.tick = self._t;
                return;
            }
            var c = itemAt(self.track, self._t);
            if (e.type === Element.LYRICS) c.lyrics.push(e._data);
            else if (e.type === Element.ARTICULATION) c.arts.push(e.name);
        });
    }
};
function newElement(type) {
    var d =
        type === Element.LYRICS
            ? { id: id(), text: "", syllabic: 0, verse: 0, placement: Placement.BELOW, lyricTicks: 0 }
            : { id: id(), text: "", tempo: 2, visible: true, followText: true, tick: 0 };
    var w = { type: type, _data: d };
    Object.keys(d).forEach(function (p) {
        if (p !== "id")
            Object.defineProperty(w, p, {
                get: () => d[p],
                set: (v) => {
                    d[p] = v;
                }
            });
    });
    return w;
}
function removeElement(e) {
    change("Delete", function () {
        if (e._tup) {
            var t = state.tuplets[e._tup];
            if (!t) return;
            dropTuplet(e._tup);
            addRests(t.track, t.tick, t.tick + t.len);
            return;
        }
        if (e._from) {
            itemById(e._cr).notes.forEach((n) => {
                if (n.id === e._from) n.tie = false;
            });
            return;
        }
        if (e._slur) {
            state.slurs = state.slurs.filter((s) => s.id !== e._slur);
            return;
        }
        if (e._lyric) {
            var k = itemById(e._cr);
            k.lyrics = k.lyrics.filter((l) => l.id !== e._lyric);
            return;
        }
        if (e._tempo) {
            state.tempos = state.tempos.filter((t) => t.id !== e._tempo);
            return;
        }
        if (e._measure !== undefined) {
            var m = state.measures[e._measure];
            for (var tr in state.tracks) state.tracks[tr] = itemsOn(tr).filter((c) => c.tick < m.tick);
            state.measures.splice(e._measure, 1);
            return;
        }
        var c = itemById(e._id);
        if (!c) return;
        if (!c.notes.length) {
            removeRest(c);
            return;
        }
        forget(c);
        var r = newItem(c.track, c.tick, c.len, c.dn, c.dd, null, c.tup),
            a = itemsOn(c.track);
        a[a.indexOf(c)] = r;
    });
}

// Commands
function rangeTracks() {
    var out = [];
    for (var s = selected.s0; s < selected.s1; s++) for (var v = 0; v < 4; v++) out.push(s * 4 + v);
    return out;
}
function eraseRange() {
    rangeTracks().forEach(function (tr) {
        var had = itemsOn(tr).filter((c) => c.tick >= selected.a && c.tick < selected.b);
        if (!had.length && tr % 4) return;
        had.forEach(function (c) {
            if (c.tup) {
                delete state.tuplets[c.tup];
            }
            if (state.tracks[tr].indexOf(c) >= 0) dropItem(c);
        });
        if (tr % 4 === 0)
            state.measures.forEach((m) => {
                if (m.tick >= selected.a && m.tick < selected.b) addRests(tr, m.tick, m.tick + m.len);
            });
    });
}
function cmd(name) {
    if (name === "escape") {
        selected = { list: [] };
        return;
    }
    if (name === "copy") {
        clipboard = { state: JSON.parse(snapshot()), s0: selected.s0, a: selected.a, b: selected.b };
        return;
    }
    change(name, function () {
        if (name === "delete") eraseRange();
        else if (name === "paste") {
            var map = {},
                off = (selected.s0 - clipboard.s0) * 4;
            for (var v = 0; v < 4; v++) {
                var from = clipboard.s0 * 4 + v,
                    to = from + off,
                    src = (clipboard.state.tracks[from] || []).filter(
                        (c) => c.tick >= clipboard.a && c.tick < clipboard.b
                    );
                state.tracks[to] = itemsOn(to).filter((c) => c.tick >= clipboard.b);
                var tmap = {};
                src.forEach(function (c) {
                    var n = JSON.parse(JSON.stringify(c));
                    n.id = map[c.id] = id();
                    n.track = to;
                    n.notes.forEach((x) => {
                        x.id = id();
                    });
                    n.lyrics.forEach((x) => {
                        x.id = id();
                    });
                    if (c.tup) {
                        if (!tmap[c.tup]) {
                            tmap[c.tup] = id();
                            var q = JSON.parse(JSON.stringify(clipboard.state.tuplets[c.tup]));
                            q.track = to;
                            state.tuplets[tmap[c.tup]] = q;
                        }
                        n.tup = tmap[c.tup];
                    }
                    itemsOn(to).push(n);
                });
                sortTrack(to);
            }
            clipboard.state.slurs.forEach(function (s) {
                if (map[s.a] && map[s.b]) state.slurs.push({ id: id(), a: map[s.a], b: map[s.b] });
            });
        } else if (name === "voice-x12") {
            var x = selected.s0 * 4,
                p = state.tracks[x] || [],
                q = state.tracks[x + 1] || [];
            p.forEach(function (c) {
                c.track = x + 1;
                if (c.tup) state.tuplets[c.tup].track = x + 1;
            });
            q.forEach(function (c) {
                c.track = x;
                if (c.tup) state.tuplets[c.tup].track = x;
            });
            state.tracks[x] = q;
            state.tracks[x + 1] = p;
            state.measures.forEach((m) => {
                if (!q.some((c) => c.tick >= m.tick && c.tick < m.tick + m.len)) addRests(x, m.tick, m.tick + m.len);
            });
        } else if (name === "tie") {
            selected.list
                .filter((e) => e._note)
                .map(function (e) {
                    var c = null,
                        n = null;
                    for (var t in state.tracks)
                        state.tracks[t].forEach(function (k) {
                            k.notes.forEach(function (y) {
                                if (y.id === e._note) {
                                    c = k;
                                    n = y;
                                }
                            });
                        });
                    return [c, n];
                })
                .forEach(function (cn) {
                    if (cn[1].tie) {
                        cn[1].tie = false;
                        return;
                    }
                    if (!tieTarget(cn[0], cn[1])) throw new Error("stand-in: tie would add a new note");
                    cn[1].tie = true;
                });
        } else if (name === "add-slur") {
            state.slurs.push({ id: id(), a: selected.list[0].parent._id, b: selected.list[1].parent._id });
        } else throw new Error("stand-in: unknown command " + name);
    });
}

// Score
function part(i) {
    var p = state.parts[i];
    return {
        _i: i,
        get startTrack() {
            return i * 4;
        },
        get endTrack() {
            return i * 4 + 4;
        },
        get longName() {
            return state.parts[i].name;
        },
        partName: p.name,
        get show() {
            return state.parts[i].show;
        },
        instrumentId: p.instr,
        get lyricCount() {
            var n = 0;
            for (var v = 0; v < 4; v++)
                itemsOn(i * 4 + v).forEach((c) => {
                    n += c.lyrics.length;
                });
            return n;
        }
    };
}
function makeScore() {
    return {
        get nstaves() {
            return state.parts.length;
        },
        get ntracks() {
            return state.parts.length * 4;
        },
        get nmeasures() {
            return state.measures.length;
        },
        get parts() {
            return state.parts.map((p, i) => part(i));
        },
        get firstMeasure() {
            return wrapMeasure(0);
        },
        get lastMeasure() {
            return wrapMeasure(state.measures.length - 1);
        },
        get lastSegment() {
            var m = state.measures[state.measures.length - 1];
            return { tick: m.tick + m.len };
        },
        firstSegment: () => segment(allTicks()[0]),
        mscoreVersion: "4.7.8",
        get spanners() {
            return state.slurs.map(function (s) {
                return {
                    type: Element.SLUR,
                    _slur: s.id,
                    get startElement() {
                        return wrapItem(itemById(s.a));
                    },
                    get endElement() {
                        return wrapItem(itemById(s.b));
                    }
                };
            });
        },
        newCursor: () => new Cursor(),
        startCmd: function (name) {
            if (openStep !== null) throw new Error("stand-in: startCmd twice");
            openStep = { name: name, state: snapshot() };
        },
        endCmd: function (rollback) {
            if (openStep === null) return;
            var o = openStep;
            openStep = null;
            if (rollback) state = JSON.parse(o.state);
            else if (snapshot() !== o.state) undoSteps.push(o);
        },
        metaTag: (k) => tags[k] || "",
        setMetaTag: (k, v) => {
            tags[k] = v;
        },
        appendPart: function (instr) {
            change("Add part", function () {
                var i = state.parts.length;
                state.parts.push({ name: instr, instr: instr, show: true });
                state.measures.forEach((m) => {
                    addRests(i * 4, m.tick, m.tick + m.len);
                });
            });
        },
        appendMeasures: function (n) {
            change("Add measure", function () {
                for (var i = 0; i < n; i++) {
                    var l = state.measures[state.measures.length - 1],
                        m = { tick: l.tick + l.len, len: l.len, num: l.num, den: l.den };
                    state.measures.push(m);
                    state.parts.forEach((p, k) => {
                        addRests(k * 4, m.tick, m.tick + m.len);
                    });
                }
            });
        },
        setInstrumentName: (p, f, n) => {
            state.parts[p._i].name = n;
        },
        setInstrumentAbbreviature: function () {},
        setPartVisible: (p, v) => {
            state.parts[p._i].show = v;
        },
        selection: {
            get isRange() {
                return selected.a !== undefined;
            },
            get startSegment() {
                return selected.a === undefined ? null : segment(selected.a);
            },
            get endSegment() {
                return selected.a === undefined ? null : segment(selected.b);
            },
            get startStaff() {
                return selected.s0;
            },
            get endStaff() {
                return selected.s1;
            },
            get elements() {
                if (selected.a === undefined) return selected.list;
                var out = [];
                rangeTracks().forEach(function (tr) {
                    itemsOn(tr).forEach((c) => {
                        if (c.tick >= selected.a && c.tick < selected.b) out.push(wrapItem(c));
                    });
                });
                return out;
            },
            select: function (e, add) {
                if (add && selected.list) selected.list.push(e);
                else selected = { list: [e] };
                return true;
            },
            selectRange: function (a, b, s0, s1) {
                selected = { a: a, b: b, s0: s0, s1: s1 };
                return true;
            },
            clear: function () {
                selected = { list: [] };
            }
        }
    };
}

// Loading and reading back, for the tests
// j.parts [name], j.measures [[num, den]] , j.tracks {track: [{t, l | (dn, dd), p, ly, tie, ...}]}, j.tuplets, j.slurs [[track, from, to]]
function load(j) {
    state = { tracks: {}, tuplets: {}, slurs: [], keys: [], tempos: [], parts: [], measures: [] };
    tags = j.tags || {};
    undoSteps = [];
    openStep = null;
    clipboard = null;
    nextId = 0;
    selected = { list: [] };
    var t = 0;
    j.measures.forEach(function (m) {
        var len = (1920 * m[0]) / m[1];
        state.measures.push({ tick: t, len: m[2] || len, num: m[0], den: m[1] });
        t += m[2] || len;
    });
    j.parts.forEach(function (n, i) {
        state.parts.push({ name: n, instr: (j.instr || [])[i] || "x", show: true });
    });
    (j.keys || []).forEach(function (k) {
        state.keys.push({ track: k[0], tick: k[1], key: k[2] });
    });
    (j.tempos || []).forEach(function (k) {
        state.tempos.push({
            id: id(),
            tick: k[0],
            tempo: k[1],
            text: k[2] || "",
            visible: k[3] !== false,
            followText: true
        });
    });
    for (var tr in j.tracks) {
        tr = Number(tr);
        var tups = {};
        j.tracks[tr].forEach(function (o) {
            var f = o.l ? reduced(o.l, 1920) : null,
                tid = 0,
                len = o.l;
            if (o.tup) {
                var k = o.tup; // {t, an, nn, l}
                if (!tups[k.t]) {
                    tups[k.t] = id();
                    var d = reduced(k.l, 1920);
                    state.tuplets[tups[k.t]] = {
                        track: tr,
                        tick: k.t,
                        len: k.l,
                        an: k.an,
                        nn: k.nn,
                        dn: d.numerator,
                        dd: d.denominator,
                        parent: 0
                    };
                    if (k.nested) {
                        var pid = id();
                        state.tuplets[pid] = {
                            track: tr,
                            tick: k.t,
                            len: k.l,
                            an: 3,
                            nn: 2,
                            dn: d.numerator,
                            dd: d.denominator,
                            parent: 0
                        };
                        state.tuplets[tups[k.t]].parent = pid;
                    }
                }
                tid = tups[k.t];
                f = reduced(o.l * k.an, 1920 * k.nn);
            }
            var c = newItem(tr, o.t, len, f.numerator, f.denominator, o.p, tid);
            if (o.ly !== undefined)
                [].concat(o.ly).forEach(function (x, v) {
                    c.lyrics.push({
                        id: id(),
                        text: x.text || x,
                        syllabic: x.syl || 0,
                        verse: x.verse !== undefined ? x.verse : v,
                        placement: x.above ? 0 : 1,
                        lyricTicks: x.ticks || 0
                    });
                });
            if (o.arts) c.arts = o.arts.slice();
            if (o.grace) c.grace = o.grace;
            if (o.extra) c.notes[0].extra = o.extra;
            if (o.beam) c.beamMode = o.beam;
            if (o.gap) c.gap = true;
            itemsOn(tr).push(c);
        });
        sortTrack(tr);
        j.tracks[tr].forEach(function (o) {
            if (o.tie)
                itemAt(tr, o.t).notes.forEach((n) => {
                    n.tie = true;
                });
        });
    }
    for (tr in state.tracks)
        state.measures.forEach(function (m) {
            var pos = m.tick,
                end = m.tick + m.len,
                list = itemsOn(tr).filter((c) => c.tick >= m.tick && c.tick < end);
            if (!list.length) return;
            list.forEach(function (c) {
                if (c.tick > pos) addRests(Number(tr), pos, c.tick, tr % 4 > 0);
                pos = c.tick + c.len;
            });
            if (pos < end) addRests(Number(tr), pos, end, tr % 4 > 0);
        });
    state.parts.forEach(function (p, i) {
        state.measures.forEach((m) => {
            if (!itemsOn(i * 4).some((c) => c.tick >= m.tick && c.tick < m.tick + m.len))
                addRests(i * 4, m.tick, m.tick + m.len);
        });
    });
    (j.slurs || []).forEach(function (s) {
        state.slurs.push({ id: id(), a: itemAt(s[0], s[1]).id, b: itemAt(s[0], s[2]).id });
    });
    curScore = makeScore();
    if (j.select) curScore.selection.selectRange.apply(null, j.select);
}
function dump(all) {
    var out = {
        tracks: {},
        slurs: state.slurs.map((s) => [itemById(s.a).track, itemById(s.a).tick, itemById(s.b).tick].join(":")).sort(),
        tempos: state.tempos
            .map((t) => [t.tick, Math.round(t.tempo * 60000) / 1000, t.visible])
            .sort((a, b) => a[0] - b[0]),
        parts: state.parts.map((p) => p.name + (p.show ? "" : " (hidden)")),
        undoSteps: undoSteps.map((u) => u.name || ""),
        measures: state.measures.length
    };
    for (var t in state.tracks)
        if (state.tracks[t].length)
            out.tracks[t] = state.tracks[t]
                .filter((c) => all || c.notes.length)
                .map(function (c) {
                    var o = { t: c.tick, l: c.len, d: c.dn + "/" + c.dd, p: c.notes.map((n) => n.pitch).sort() };
                    var ties = c.notes.filter((n) => n.tie).map((n) => n.pitch);
                    if (ties.length) o.tie = ties;
                    if (c.lyrics.length)
                        o.ly = c.lyrics.map((l) => [l.text, l.syllabic, l.verse, l.placement, l.lyricTicks]);
                    if (c.arts.length) o.arts = c.arts;
                    if (c.grace) o.grace = c.grace;
                    if (c.tup) o.tup = state.tuplets[c.tup].an + ":" + state.tuplets[c.tup].nn;
                    if (c.beamMode) o.beam = c.beamMode;
                    if (c.gap) o.gap = true;
                    if (c.notes.some((n) => n.extra)) o.extra = c.notes.map((n) => n.extra).join("");
                    return o;
                });
    return out;
}
