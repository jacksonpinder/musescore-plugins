const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("./load.js");

const planner = load(["BarbershopFill/planner.js"]);
const roles = planner.makeRoles(0, 1);

function note(tick, length, extra = {}) {
    return { tick, end: tick + length, isChord: true, dn: length / 480, dd: 4, tieFwd: false, beamMode: 0, tuplet: null, ...extra };
}
function rest(tick, length) {
    return note(tick, length, { isChord: false });
}
function plan(tracks) {
    return plain(planner.planMeasure({ number: 1, a: 0, b: 1920, tracks }, roles));
}

test("the Lead's rhythm goes to the other three parts", () => {
    const p = plan({ 1: [note(0, 960), rest(960, 480), note(1440, 480)] });
    assert.equal(p.source, "lead");
    assert.deepEqual(p.writes.map((w) => w.target.name), ["bass", "tenor", "bari"]);
    assert.deepEqual(p.writes[0].crs.map((c) => [c.tick, c.isChord]), [[0, true], [960, false], [1440, true]]);
});

test("an empty Lead falls back to Bass, then Tenor, then Bari", () => {
    assert.equal(plan({ 1: [rest(0, 1920)], 5: [note(0, 1920)], 0: [note(0, 960)] }).source, "bass");
    assert.equal(plan({ 0: [note(0, 960)], 4: [note(0, 480)] }).source, "tenor");
    assert.equal(plan({ 4: [note(0, 480)] }).source, "bari");
    assert.equal(plan({}).source, null);
});

test("a part that already has notes there is left alone", () => {
    const p = plan({ 1: [note(0, 1920)], 0: [rest(0, 960), note(960, 960)] });
    assert.deepEqual(p.skipped, ["tenor"]);
    assert.deepEqual(p.writes.map((w) => w.target.name), ["bass", "bari"]);
});

test("nested tuplets and tuplets cut by the selection aren't copied", () => {
    const tuplet = { key: 0, an: 3, nn: 2, durN: 1, durD: 4, count: 3, nested: false };
    const triplet = [0, 160, 320].map((t) => note(t, 160, { tuplet }));
    assert.equal(planner.prepareSource(triplet, 0, 1920, {}).length, 3);
    assert.equal(planner.prepareSource(triplet, 160, 1920, {}).length, 0);
    const nested = triplet.map((c) => ({ ...c, tuplet: { ...tuplet, nested: true } }));
    assert.equal(planner.prepareSource(nested, 0, 1920, {}).length, 0);
});

test("placeholder notes follow the key signature", () => {
    assert.equal(planner.placeholderPitch("bass", 0), 48);
    assert.equal(planner.placeholderPitch("bass", 2), 49);
    assert.equal(planner.placeholderPitch("lead", -3), 56);
});

test("only plain and dotted note values are accepted", () => {
    for (const [n, d] of [[1, 4], [3, 8], [7, 16], [1, 1]]) assert.equal(planner.isValidDuration(n, d), true);
    for (const [n, d] of [[5, 8], [1, 3], [0, 4]]) assert.equal(planner.isValidDuration(n, d), false);
});

test("a tuplet that can't be copied is reported", () => {
    const tuplet = { key: 480, an: 3, nn: 2, durN: 1, durD: 4, count: 3, nested: true };
    const lead = [note(0, 480), note(480, 160, { tuplet }), note(960, 960)];
    const result = plan({ 0: [], 1: lead, 4: [], 5: [] });
    assert.equal(result.tuplet, true);
    assert.deepEqual(result.writes[0].crs.map((cr) => cr.tick), [0, 960]);
});

test("the message names the parts and measures left alone", () => {
    const left = (measure, skipped, tuplet = false) => ({ measure, skipped, tuplet });
    const plans = [left(1, ["tenor"]), left(2, ["tenor", "bari"]), left(3, []), left(5, ["tenor"], true)];
    assert.deepEqual(plain(planner.leftOut(plans, [7])), [
        "Tenor already has notes in mm. 1-2, 5.",
        "Bari already has notes in m. 2.",
        "A tuplet couldn't be copied in mm. 5, 7.",
    ]);
    assert.deepEqual(plain(planner.leftOut([left(1, [])], [])), []);
});
