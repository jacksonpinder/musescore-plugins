const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("./load.js");

const BAR = 1920;
// Each part's track in the original score and on the staves Build adds.
const TENOR = [0, 8], LEAD = [1, 12], BARI = [4, 16], BASS = [5, 20];
const PARTS = [TENOR, LEAD, BARI, BASS];

function open(scoreData) {
    const reports = [];
    const scope = load(["tests/score.js", "CantAI_Staves/cantai.js"], {
        title: "Test", version: "0", mscoreMajorVersion: 4, mscoreMinorVersion: 7, mscoreUpdateVersion: 8,
        runReport: { show: (headline, notes, attention, problems) => reports.push(plain({ headline, notes, attention, problems })) }
    });
    scope.load(scoreData);
    return {
        run(mode) { scope.run(mode); return reports.at(-1); },
        read: () => plain(scope.dump()),
        undo: () => scope.undo(),
        setPitch(track, tick, pitch) { scope.itemAt(track, tick).notes[0].pitch = pitch; },
        setTie(track, tick, on) { scope.itemAt(track, tick).notes[0].tie = on; },
        setLyric(track, tick, text) { scope.itemAt(track, tick).lyrics[0].text = text; },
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
        assertInSync(score.read(), `round ${round}`);
    }
});
