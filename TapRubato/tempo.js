.pragma library

// Which tempo markings Tap Rubato has to look after. The score objects come
// from the QML side.

// Rit. and accel. lines that play during [start, end): those that lie inside
// it, and those that start before it or run past it.
function playingLines(spanners, lineType, start, end) {
    var out = { inside: [], across: [] };
    for (var i = 0; i < spanners.length; i++) {
        var line = spanners[i];
        if (line.type !== lineType || !line.play) {
            continue;
        }
        var from = line.spannerTick.ticks, to = from + line.spannerTicks.ticks;
        if (from < end && to > start) {
            (from >= start && to <= end ? out.inside : out.across).push(line);
        }
    }
    return out;
}

// True for "a tempo" and "Tempo I", which MuseScore plays at an earlier tempo
// rather than one of their own.
function takesEarlierTempo(mark) {
    var text = plainText(mark);
    return !!mark.followText && /tempo/i.test(text) && text.indexOf("=") < 0;
}

// True for "Tempo I" and "Tempo primo", which play the score's first tempo.
function takesFirstTempo(mark) {
    return takesEarlierTempo(mark) && /tempo\s+(I|1|primo)(\W|$)/i.test(plainText(mark));
}

function plainText(mark) {
    return String(mark.text).replace(/<[^>]*>/g, "");
}
