// Shared by the three Select Voice plugins. Keeps the selected elements that
// belong to one voice: notes, rests, and what is attached to them, like
// articulations, lyrics, dynamics, slurs and hairpins.

// Staff/system-level items that live on voice 1's track but aren't really
// "in" voice 1. Built lazily because some enum names may not exist in every
// 4.x release.
function structuralTypes(Element) {
    var names = ["BAR_LINE", "CLEF", "KEYSIG", "TIMESIG", "MEASURE",
                 "MEASURE_NUMBER", "MMREST_RANGE", "LAYOUT_BREAK", "SPACER",
                 "TEMPO_TEXT", "REHEARSAL_MARK", "SYSTEM_TEXT", "JUMP",
                 "MARKER", "VOLTA", "VOLTA_SEGMENT", "BRACKET",
                 "BRACKET_ITEM", "BEAM", "STEM", "HOOK", "LEDGER_LINE"];
    var types = {};
    for (var i = 0; i < names.length; ++i) {
        if (Element[names[i]] !== undefined)
            types[Element[names[i]]] = true;
    }
    return types;
}

// voice is 0-based (0 = Voice 1).
function selectVoice(score, Element, voice) {
    if (!score)
        return;

    var sel = score.selection;
    var src = sel.elements;
    if (!src || src.length === 0)
        return;     // nothing selected: do nothing

    var skip = structuralTypes(Element);
    var keep = [];
    for (var i = 0; i < src.length; ++i) {
        var e = src[i];
        if (!e || e.track < 0 || skip[e.type])
            continue;
        if (e.track % 4 === voice)
            keep.push(e);
    }

    score.startCmd();
    sel.clear();
    for (var j = 0; j < keep.length; ++j)
        sel.select(keep[j], true);
    score.endCmd();
}
