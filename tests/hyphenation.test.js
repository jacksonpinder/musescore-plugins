const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./load.js");

const { words } = load(["LyricsHyphenation/HyphenDict.js"]);
const hyphenation = load(["LyricsHyphenation/Hyphenation.js"], { HyphenDict: { words } });

// "fi-nish" -> "fin-ish", or the status when there is nothing to fix
function check(sung) {
    const word = sung.replaceAll("-", "");
    const breaks = [];
    let at = 0;
    for (const part of sung.split("-").slice(0, -1)) breaks.push((at += part.length));
    const result = hyphenation.check(word, breaks);
    return result.status === "wrong" ? hyphenation.hyphenate(word, result.suggestion) : result.status;
}

test("moves a break to where the dictionary has it", () => {
    assert.equal(check("fi-nish"), "fin-ish");
    assert.equal(check("Ha-ppy"), "Hap-py");
});

test("accepts dictionary breaks, and words sung with fewer syllables", () => {
    assert.equal(check("won-der-ful"), "ok");
    assert.equal(check("won-derful"), "ok");
});

test("works out endings from the word they were added to", () => {
    assert.equal(check("ru-nning"), "run-ning");
    assert.equal(check("sin-ging"), "sing-ing");
    assert.equal(check("mak-ing"), "ok");
});

test("leaves extra syllables and unknown words alone", () => {
    assert.equal(check("fi-re-fly"), "extra");
    assert.equal(check("shoo-be-doo-wah"), "unknown");
});
