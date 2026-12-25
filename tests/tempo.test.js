const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("./load.js");

const tempo = load(["TapRubato/tempo.js"]);
const LINE = 1;

function line(from, to, extra = {}) {
    return { type: LINE, play: true, spannerTick: { ticks: from }, spannerTicks: { ticks: to - from }, ...extra };
}
function find(lines) {
    const found = plain(tempo.playingLines(lines, LINE, 1920, 3840));
    return [found.inside.length, found.across.length];
}

test("finds rit. and accel. lines inside the passage", () => {
    assert.deepEqual(find([line(1920, 3840), line(2400, 2880), line(0, 1920), line(3840, 5760)]), [2, 0]);
});

test("tells lines that cross the edge of the passage apart", () => {
    assert.deepEqual(find([line(960, 2400), line(2400, 4800), line(0, 9600)]), [0, 3]);
});

test("ignores other lines and lines that don't play", () => {
    assert.deepEqual(find([line(1920, 3840, { type: 2 }), line(1920, 3840, { play: false })]), [0, 0]);
});

test("knows the markings that go back to an earlier tempo", () => {
    const takes = (text, followText = true) => tempo.takesEarlierTempo({ text, followText });
    assert.equal(takes("a tempo"), true);
    assert.equal(takes("<b>Tempo I</b>"), true);
    assert.equal(takes("<sym>metNoteQuarterUp</sym> = 90"), false);
    assert.equal(takes("Andante"), false);
    assert.equal(takes("a tempo", false), false);
});

test("tells Tempo I from a tempo", () => {
    const first = (text) => tempo.takesFirstTempo({ text, followText: true });
    assert.equal(first("Tempo I"), true);
    assert.equal(first("<i>Tempo primo</i>"), true);
    assert.equal(first("a tempo"), false);
    assert.equal(first("a tempo in 4"), false);
});
