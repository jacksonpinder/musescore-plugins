const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("./load.js");

const BAR = 1920;
// Each part's track in the original score and on the staves Build adds.
const TENOR = [0, 8], LEAD = [1, 12], BARI = [4, 16], BASS = [5, 20];
const PARTS = [TENOR, LEAD, BARI, BASS];

function open(scoreData) {
    const reports = [];
    let later = 0;
    class Clock extends Date { static now() { return Date.now() + later; } }
    const scope = load(["tests/score.js", "CantAI_Staves/cantai.js"], {
        title: "Test", version: "0", Date: Clock, mscoreMajorVersion: 4, mscoreMinorVersion: 7, mscoreUpdateVersion: 8,
        runReport: { show: (headline, notes, attention, problems) => reports.push(plain({ headline, notes, attention, problems })) }
    });
    scope.load(scoreData);
    return {
        run(mode) { scope.run(mode); return reports.at(-1); },
        read: () => plain(scope.dump()),
        undo: () => scope.undo(),
        setPitch(track, tick, pitch) { scope.itemAt(track, tick).notes[0].pitch = pitch; },
        setTie(track, tick, on) { scope.itemAt(track, tick).notes[0].tie = on; },
        clear(track, from, to) {
            scope.itemsOn(track).filter((c) => c.tick >= from && c.tick < to).forEach((c) => scope.removeElement(scope.wrapItem(c)));
        },
        addMark(track, tick) { scope.itemAt(track, tick).notes[0].extra = "fingering"; },
        addGraceNote(track, tick) { scope.itemAt(track, tick).grace = 1; },
        split(track, tick) {      // a quarter into two eighths
            const items = scope.state.tracks[track];
            const at = items.findIndex((c) => c.tick === tick);
            const half = structuredClone(plain(items[at]));
            Object.assign(items[at], { len: 240, dd: 8 });
            items.splice(at + 1, 0, { ...half, id: 9000 + tick, tick: tick + 240, len: 240, dd: 8, lyrics: [], grace: 0,
                notes: half.notes.map((n) => ({ ...n, id: 9500 + tick, extra: "" })) });
        },
        addStaffOnTop() {
            const moved = {};
            for (const t in scope.state.tracks) {
                moved[Number(t) + 4] = scope.state.tracks[t];
                scope.state.tracks[t].forEach((c) => (c.track += 4));
            }
            scope.state.tracks = moved;
            scope.state.parts.unshift({ name: "Piano", instr: "piano", show: true });
            for (const m of scope.state.measures) scope.itemsOn(0).push(scope.newItem(0, m.tick, 1920, 1, 1, [84]));
        },
        wait(minutes) { later += minutes * 60000; },
        pitch: (track, tick) => scope.itemAt(track, tick)?.notes[0]?.pitch,
        item: (track, tick) => plain(scope.itemAt(track, tick)),
        setLyric(track, tick, text) { scope.itemAt(track, tick).lyrics[0].text = text; },
        setLyricLine(track, tick, ticks) { scope.itemAt(track, tick).lyrics[0].lyricTicks = ticks; },
        setTag: (name, value) => { scope.tags[name] = value; },
        record: () => JSON.parse(scope.tags.cantaiSync),
        lyric: (track, tick) => scope.itemAt(track, tick).lyrics[0]?.text
    };
}

// Two bars of quarter notes in each voice, words on the Lead only.
function sampleScore() {
    const line = (first, words) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
        ({ t: i * 480, l: 480, p: [first + (i % 4)], ...(words && { ly: words[i] }) }));
    return {
        parts: ["Tenor/Lead", "Bari/Bass"],
        measures: [[4, 4], [4, 4]],
        keys: [[0, 0, -1]],
        tracks: { 0: line(67), 1: line(60, ["one", "two", "three", "four", "five", "six", "sev", "en"]), 4: line(55), 5: line(48) },
        slurs: [[1, 0, 480]]
    };
}

function built() {
    const score = open(sampleScore());
    score.run("build");
    return score;
}

const music = (score, track) => (score.tracks[track] || []).map((c) => [c.t, c.l, c.p, c.tie || []]);
const slurs = (score, track) => score.slurs.map((s) => s.split(":")).filter((s) => Number(s[0]) === track).map((s) => s.slice(1));
function assertInSync(score, message) {
    for (const [original, cantai] of PARTS) {
        assert.deepEqual(music(score, cantai), music(score, original), message);
        assert.deepEqual(slurs(score, cantai), slurs(score, original), message);
    }
}

test("Build puts each voice on its own hidden staff and leaves the original alone", () => {
    const score = open(sampleScore());
    const before = score.read();
    const report = score.run("build");
    const after = score.read();
    assert.deepEqual(report.problems, []);
    assert.deepEqual(after.parts.slice(2), ["Tenor", "Lead", "Bari", "Bass"].map((p) => `CantAI ${p} (hidden)`));
    assertInSync(after);
    for (const [original] of PARTS) assert.deepEqual(after.tracks[original], before.tracks[original]);
    assert.equal(after.measures, 2);
});

test("Build fills in the Lead's words on the other parts", () => {
    const score = open(sampleScore());
    score.run("build");
    for (const [, cantai] of PARTS) assert.equal(score.lyric(cantai, BAR), "five");
    // Slurred from "one", so the Lead's second note keeps its own word.
    assert.equal(score.lyric(LEAD[1], 480), "two");
});

test("Update CantAI copies a changed note and a tie over a bar line in one run", () => {
    const score = open(sampleScore());
    score.run("build");
    score.setPitch(LEAD[0], 1440, 60);
    score.setTie(LEAD[0], 1440, true);
    const report = score.run("toCantai");
    assert.deepEqual(report.problems, []);
    assertInSync(score.read());
    assert.equal(score.run("toCantai").headline, "Already in sync");
});

test("Update original copies notes back and keeps the original's lyrics", () => {
    const score = open(sampleScore());
    score.run("build");
    score.setPitch(LEAD[1], 480, 65);
    score.run("toOriginal");
    assertInSync(score.read());
    assert.equal(score.lyric(LEAD[0], 480), "two");
});

test("a lyric edited on a CantAI staff stays when only lyrics changed", () => {
    const score = open(sampleScore());
    score.run("build");
    score.setLyric(LEAD[1], 0, "wun");
    score.setLyric(LEAD[0], 480, "too");
    score.run("toCantai");
    assert.equal(score.lyric(LEAD[1], 0), "wun");
    assert.equal(score.lyric(LEAD[1], 480), "too");
});

test("Toggle shows and hides the four staves", () => {
    const score = open(sampleScore());
    score.run("build");
    score.run("toggle");
    assert.ok(score.read().parts.every((p) => !p.endsWith("(hidden)")));
    score.run("toggle");
    assert.equal(score.read().parts.filter((p) => p.endsWith("(hidden)")).length, 4);
});

test("a score with no CantAI staves is reported, not changed", () => {
    const score = open(sampleScore());
    const before = score.read();
    assert.match(score.run("toCantai").problems[0], /Run Build staves/);
    assert.deepEqual(score.read(), before);
});

test("an update copies only the measures changed on its own side", () => {
    const score = built();
    score.setPitch(TENOR[0], 0, 72);
    score.setPitch(LEAD[1], BAR, 65);
    const report = score.run("toOriginal");
    assert.equal(score.pitch(TENOR[0], 0), 72);
    assert.equal(score.pitch(LEAD[0], BAR), 65);
    assert.match(report.attention[0], /Changed only in the original: Tenor m\. 1/);
    score.run("toCantai");
    assertInSync(score.read());
});

test("a measure changed on both sides waits for a second run", () => {
    const score = built();
    score.setPitch(LEAD[0], 0, 62);
    score.setPitch(LEAD[1], 0, 64);
    const report = score.run("toOriginal");
    assert.match(report.attention[0], /Both sides changed in Lead m\. 1/);
    assert.equal(score.pitch(LEAD[0], 0), 62);
    score.run("toOriginal");
    assert.equal(score.pitch(LEAD[0], 0), 64);
});

test("copying a measure doesn't make the one before it look edited", () => {
    const score = built();
    score.setPitch(LEAD[0], 1440, 60);
    score.setTie(LEAD[0], 1440, true);
    score.run("toCantai");
    score.clear(LEAD[1], 0, BAR);
    score.setPitch(LEAD[1], BAR, 66);
    score.split(LEAD[1], BAR);
    assert.match(score.run("toOriginal").attention[0], /would delete every note in Lead m\. 1/);
    score.run("toOriginal");
    assertInSync(score.read());
});

test("the second run counts only soon after, for the same update and the same notes", () => {
    const score = built();
    score.setPitch(LEAD[0], 0, 62);
    score.setPitch(LEAD[1], 0, 64);
    score.run("toOriginal");
    score.wait(11);
    score.run("toOriginal");
    score.run("toCantai");
    score.setPitch(LEAD[0], 480, 59);
    score.run("toCantai");
    assert.equal(score.pitch(LEAD[0], 0), 62);
    assert.equal(score.pitch(LEAD[1], 0), 64);
});

test("a score last synced by an older version asks before copying", () => {
    const score = built();
    score.setTag("cantaiSync", JSON.stringify({ v: 1, roles: score.record().lyrics }));
    score.setPitch(LEAD[1], 0, 64);
    assert.match(score.run("toOriginal").attention[0], /no record of which side changed last in Lead m\. 1/);
    assert.equal(score.pitch(LEAD[0], 0), 60);
    score.run("toOriginal");
    assert.equal(score.pitch(LEAD[0], 0), 64);
});

test("nothing is written when a staff was added on top", () => {
    const score = built();
    score.setPitch(LEAD[1], 0, 64);
    score.addStaffOnTop();
    const before = score.read();
    for (const mode of ["toOriginal", "toCantai", "build"]) {
        const report = score.run(mode);
        assert.match([...report.problems, ...report.attention][0], /top two staves aren't the ones/);
        assert.deepEqual(score.read(), before);
    }
});

test("a pitch change keeps grace notes, marks, slurs and lyric lines on the original", () => {
    const score = built();
    score.addMark(LEAD[0], 0);
    score.addGraceNote(LEAD[0], 0);
    score.setLyricLine(LEAD[0], 0, 480);
    const before = score.item(LEAD[0], 0);
    score.setPitch(LEAD[1], 0, 64);
    assert.deepEqual(score.run("toOriginal").problems, []);
    before.notes[0].pitch = 64;
    assert.deepEqual(score.item(LEAD[0], 0), before);
    assertInSync(score.read());
});

test("a rhythm change that would remove markings asks first", () => {
    const score = built();
    score.addMark(LEAD[0], 0);
    score.split(LEAD[1], 960);
    const before = score.read().tracks[LEAD[0]];
    assert.match(score.run("toOriginal").attention[0], /would remove grace notes.* in Lead m\. 1/);
    assert.deepEqual(score.read().tracks[LEAD[0]], before);
    score.run("toOriginal");
    assertInSync(score.read());
});

test("your CantAI lyrics stay when the notes in their measure change", () => {
    for (const change of [(s) => s.setPitch(LEAD[0], 1440, 66), (s) => s.split(LEAD[0], 1440)]) {
        const score = built();
        score.setLyric(LEAD[1], 0, "wun");
        change(score);
        score.run("toCantai");
        assert.equal(score.lyric(LEAD[1], 0), "wun");
        assertInSync(score.read());
    }
});

test("after undoing an update, the next one says so instead of being done", () => {
    const score = built();
    score.setLyric(LEAD[0], 0, "won");
    score.setPitch(LEAD[0], 480, 66);
    score.run("toCantai");
    while (score.pitch(LEAD[1], 480) === 66 || score.lyric(LEAD[1], 0) === "won") score.undo();
    const report = score.run("toCantai");
    assert.equal(report.headline, "Nothing copied");
    assert.match(report.attention.join(), /undone in Lead m\. 1/);
    assert.match(report.attention.join(), /"one" \(original: "won"\)/);
    score.run("toCantai");
    assert.equal(score.pitch(LEAD[1], 480), 66);
    assert.equal(score.lyric(LEAD[1], 0), "won");
});

test("undoing an update doesn't let the other one bring old notes back", () => {
    const score = built();
    score.setPitch(LEAD[0], 480, 66);
    score.run("toCantai");
    while (score.pitch(LEAD[1], 480) === 66) score.undo();
    score.run("toOriginal");
    assert.equal(score.pitch(LEAD[0], 480), 66);
});

test("building again asks before it replaces your changes", () => {
    const score = built();
    score.setPitch(BASS[1], BAR, 40);
    score.setLyric(LEAD[1], 0, "wun");
    const before = score.read();
    const report = score.run("build");
    assert.equal(report.headline, "Nothing rebuilt yet");
    assert.match(report.attention.join(), /Bass m\. 2/);
    assert.match(report.attention.join(), /1 lyric.*"wun"/);
    assert.deepEqual(score.read(), before);
    assert.equal(score.run("build").headline, "CantAI staves rebuilt");
    assertInSync(score.read());
    assert.equal(score.lyric(LEAD[1], 0), "one");
});

test("building again doesn't ask when only the original changed", () => {
    const score = built();
    score.setPitch(LEAD[0], 0, 64);
    assert.equal(score.run("build").headline, "CantAI staves rebuilt");
    assertInSync(score.read());
});

test("a build undone halfway isn't copied to the original", () => {
    const score = open(sampleScore());
    score.run("build");
    const before = score.read().tracks;
    while (score.undo()) {
        if (score.read().parts.length < 6 || score.read().measures !== 2) break;
        score.run("toOriginal");
        score.wait(11);
        for (const [original] of PARTS) assert.deepEqual(score.read().tracks[original], before[original]);
    }
});

test("random edits end up in sync after one update, either way", () => {
    let seed = 1;
    const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
    // One bar of random quarters, eighths, halves, rests, ties and triplets.
    function randomBar(start) {
        const out = [];
        for (let at = 0; at < BAR; ) {
            if (random(5) === 0 && at % 480 === 0) {
                const tup = { t: start + at, an: 3, nn: 2, l: 480 };
                for (let i = 0; i < 3; i++) out.push({ t: start + at + i * 160, l: 160, p: [60 + random(3)], tup });
                at += 480;
                continue;
            }
            const l = [240, 480, 960].filter((n) => n <= BAR - at)[random(at > BAR - 960 ? (at > BAR - 480 ? 1 : 2) : 3)];
            out.push({ t: start + at, l, ...(random(6) && { p: [60 + random(3)] }) });
            at += l;
        }
        return out;
    }
    function addTies(items) {
        items.forEach((c, i) => {
            const next = items[i + 1];
            if (c.p && next?.p && c.p[0] === next.p[0] && random(2)) c.tie = 1;
        });
        return items;
    }
    const randomLine = () => addTies([0, 1, 2].flatMap((bar) => randomBar(bar * BAR)));
    for (let round = 0; round < 40; round++) {
        const tracks = {};
        for (const [original, cantai] of PARTS) {
            tracks[original] = randomLine();
            tracks[cantai] = random(2) ? randomLine() : structuredClone(tracks[original]);
        }
        const score = open({
            parts: ["Tenor/Lead", "Bari/Bass", "CantAI Tenor", "CantAI Lead", "CantAI Bari", "CantAI Bass"],
            measures: [[4, 4], [4, 4], [4, 4]],
            tracks
        });
        const report = score.run(round % 2 ? "toCantai" : "toOriginal");
        assert.deepEqual(report.problems, [], `round ${round}`);
        // With no record of an earlier sync, the first run only asks.
        assert.deepEqual(score.run(round % 2 ? "toCantai" : "toOriginal").problems, []);
        assertInSync(score.read(), `round ${round}`);
    }
});
