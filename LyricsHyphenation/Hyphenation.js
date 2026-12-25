.pragma library
.import "HyphenDict.js" as HyphenDict

// Dictionary hyphenation of English words for the Lyrics Hyphenation Check
// plugin. Breaks are letter offsets: "fin-ish" -> [3].

var dict = null;   // lower-case word -> "fin-ish" or "pres-ent|pre-sent"

function load() {
    if (dict)
        return;
    dict = Object.create(null);
    var tokens = HyphenDict.words.split(" ");
    for (var i = 0; i < tokens.length; ++i)
        dict[tokens[i].split("|")[0].replace(/-/g, "")] = tokens[i];
}

function breaksOf(hyphenated) {
    var out = [];
    var parts = hyphenated.split("-");
    var at = 0;
    for (var i = 0; i < parts.length - 1; ++i) {
        at += parts[i].length;
        out.push(at);
    }
    return out;
}

function withBreak(breaks, at, wordLength) {
    var out = [];
    for (var i = 0; i < breaks.length; ++i) {
        if (breaks[i] < at)
            out.push(breaks[i]);
    }
    if (at > 0 && at < wordLength)
        out.push(at);
    return out;
}

function shifted(breaks, by) {
    return breaks.map(function(b) { return b + by; });
}

function exact(w) {
    var entry = dict[w];
    return entry ? entry.split("|").map(breaksOf) : null;
}

function ends(w, suffix) {
    return w.length > suffix.length + 1 && w.slice(-suffix.length) === suffix;
}

function isVowel(c) {
    return "aeiouy".indexOf(c) >= 0;
}

// Ways the end of w can be an inflection or suffix on a dictionary word.
// Each rule: the stem to look up, and where the new break goes (null = the
// suffix adds no syllable).
function suffixRules(w) {
    var n = w.length;
    var rules = [];
    function rule(stem, at) { rules.push({ stem: stem, at: at }); }

    if (ends(w, "'s")) rule(w.slice(0, -2), null);
    if (ends(w, "ies")) rule(w.slice(0, -3) + "y", null);
    if (ends(w, "es") && /(s|x|z|ch|sh)$/.test(w.slice(0, -2))) rule(w.slice(0, -2), n - 2);
    if (ends(w, "es") && /[cgsz]e$/.test(w.slice(0, -1))) rule(w.slice(0, -1), n - 2);
    if (ends(w, "s") && !ends(w, "ss")) rule(w.slice(0, -1), null);

    if (ends(w, "ied")) rule(w.slice(0, -3) + "y", null);
    if (ends(w, "ed")) {
        var adds = /[td]/.test(w[n - 3]);
        var dbl = w[n - 3] === w[n - 4];
        rule(w.slice(0, -2), adds ? n - 2 : null);                       // want-ed, played
        rule(w.slice(0, -1), adds ? n - 2 : null);                       // fad-ed, loved
        if (dbl) rule(w.slice(0, -3), adds ? n - 3 : null);              // plot-ted, stopped
    }

    var suffixes = ["ing", "er", "est"];
    for (var i = 0; i < suffixes.length; ++i) {
        var s = suffixes[i];
        if (!ends(w, s))
            continue;
        var cut = n - s.length;
        var dblHere = cut > 2 && w[cut - 1] === w[cut - 2] && !isVowel(w[cut - 1]);
        rule(w.slice(0, cut), cut);                                      // sing-ing
        rule(w.slice(0, cut) + "e", /[^aeiou]l$/.test(w.slice(0, cut)) ? cut - 1 : cut);  // mak-ing, tick-ling
        if (dblHere) rule(w.slice(0, cut - 1), cut - 1);                 // run-ning
        if (w[cut - 1] === "i" && s !== "ing") rule(w.slice(0, cut - 1) + "y", cut);       // hap-pi-er
    }

    var tails = ["ly", "ness", "ful", "less", "ment", "ments"];
    for (var j = 0; j < tails.length; ++j) {
        var t = tails[j];
        if (!ends(w, t))
            continue;
        var c = n - t.length;
        rule(w.slice(0, c), c);                                          // kind-ly
        if (w[c - 1] === "i") rule(w.slice(0, c - 1) + "y", c);          // hap-pi-ness
    }
    return rules;
}

// Breaks for w (lower case), trying the word list first, then suffixes,
// the prefixes un-/re-, and two-word compounds. Returns
// { variants: [[breaks], ...], from: "stem word" or "" } or null.
function lookup(w, depth) {
    var found = exact(w);
    if (found)
        return { variants: found, from: "" };
    if (depth >= 2 || w.length < 4)
        return null;

    var rules = suffixRules(w);
    for (var i = 0; i < rules.length; ++i) {
        var r = rules[i];
        if (r.stem.length < 2)
            continue;
        var stem = lookup(r.stem, depth + 1);
        if (!stem)
            continue;
        return {
            variants: stem.variants.map(function(b) {
                return r.at === null ? withBreak(b, w.length, w.length).filter(function(x) { return x < w.length - 1; })
                                     : withBreak(b, r.at, w.length);
            }),
            from: stem.from || r.stem
        };
    }

    var prefixes = ["un", "re"];
    for (var p = 0; p < prefixes.length; ++p) {
        if (w.indexOf(prefixes[p]) !== 0 || w.length < prefixes[p].length + 3)
            continue;
        var rest = lookup(w.slice(prefixes[p].length), depth + 1);
        if (rest) {
            return {
                variants: rest.variants.map(function(b) { return [prefixes[p].length].concat(shifted(b, prefixes[p].length)); }),
                from: rest.from || w.slice(prefixes[p].length)
            };
        }
    }

    for (var k = 3; k <= w.length - 3; ++k) {
        var a = exact(w.slice(0, k));
        var b2 = exact(w.slice(k));
        if (a && b2) {
            return {
                variants: [a[0].concat([k], shifted(b2[0], k))],
                from: w.slice(0, k) + " + " + w.slice(k)
            };
        }
    }
    return null;
}

function isSubset(small, big) {
    for (var i = 0; i < small.length; ++i) {
        if (big.indexOf(small[i]) < 0)
            return false;
    }
    return true;
}

// The `count` breaks of `options` closest to `wanted`, in order.
function closest(wanted, options) {
    var best = null;
    var bestCost = Infinity;
    function pick(i, start, chosen, cost) {
        if (cost >= bestCost)
            return;
        if (i === wanted.length) {
            best = chosen.slice();
            bestCost = cost;
            return;
        }
        for (var j = start; j <= options.length - (wanted.length - i); ++j) {
            chosen.push(options[j]);
            pick(i + 1, j + 1, chosen, cost + Math.abs(options[j] - wanted[i]));
            chosen.pop();
        }
    }
    pick(0, 0, [], 0);
    return best;
}

// Checks a word's syllable breaks against the dictionary.
//   word: letters (any case, apostrophes allowed); breaks: the user's breaks.
// Returns { status, suggestion, from }:
//   "ok"       - the breaks are dictionary breaks (a word sung with fewer
//                syllables just needs its breaks to be among them)
//   "wrong"    - suggestion holds the dictionary breaks to use instead
//   "extra"    - more syllables than the dictionary has; left alone
//   "unknown"  - not in the word list
function check(word, breaks) {
    load();
    var w = word.toLowerCase().replace(/’/g, "'");
    var found = lookup(w, 0);
    if (!found)
        return { status: "unknown", suggestion: null, from: "" };

    var bestFit = null;
    var bestCost = Infinity;
    var fits = false;
    for (var i = 0; i < found.variants.length; ++i) {
        var v = found.variants[i];
        if (breaks.length > v.length)
            continue;
        fits = true;
        if (isSubset(breaks, v))
            return { status: "ok", suggestion: null, from: found.from };
        var c = closest(breaks, v);
        var cost = 0;
        for (var j = 0; j < c.length; ++j)
            cost += Math.abs(c[j] - breaks[j]);
        if (cost < bestCost) {
            bestCost = cost;
            bestFit = c;
        }
    }
    if (!fits)
        return { status: "extra", suggestion: null, from: found.from };
    return { status: "wrong", suggestion: bestFit, from: found.from };
}

// "finish", [3] -> "fin-ish"
function hyphenate(word, breaks) {
    var out = "";
    var last = 0;
    for (var i = 0; i < breaks.length; ++i) {
        out += word.slice(last, breaks[i]) + "-";
        last = breaks[i];
    }
    return out + word.slice(last);
}

// Puts new text into a lyric's rich text ("<b>fi</b>"), keeping formatting
// that covers all of it. Returns null when only part of it is formatted: the
// new letters can't be matched to the old ones, and a tag left without its
// partner would damage the saved score.
function replaceText(raw, text) {
    var open = raw.match(/^(?:<[^>\/][^>]*>)*/)[0];
    var rest = raw.slice(open.length);
    var close = rest.match(/(?:<\/[^>]+>)*$/)[0];
    if (/[<>]/.test(rest.slice(0, rest.length - close.length)))
        return null;
    var opened = (open.match(/<[^>]*[^>\/]>/g) || []).map(function(tag) { return tag.match(/^<(\w+)/)[1]; });
    var closed = (close.match(/\w+/g) || []).reverse();
    if (opened.join() !== closed.join())
        return null;
    return open + escapeXml(text) + close;
}

function escapeXml(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
