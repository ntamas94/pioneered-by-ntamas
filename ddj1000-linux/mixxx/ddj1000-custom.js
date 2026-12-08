// DDJ-1000 additions: rekordbox-style BEAT JUMP pad mode with two pages and
// pad colours, and SHIFT + browse to zoom all four waveforms.
var DDJ1000Custom = {};

// Pad colours: DDJ palette numbers 1..127.
DDJ1000Custom.colors = {
    red: 0x05,
    orange: 0x0E,
    blue: 0x2A,
    lightBlue: 0x24,
    hotcue: 0x2A,
    off: 0x00,
};

// Pads A-H: A=+1, B=-1, C=+2, D=-2 ... Page 2 is 16 times bigger.
DDJ1000Custom.sizes = [
    [1, 1, 2, 2, 4, 4, 8, 8],
    [16, 16, 32, 32, 64, 64, 128, 128],
];
DDJ1000Custom.layout = [
    ["red", "red", "orange", "orange", "orange", "orange", "red", "red"],
    ["blue", "blue", "lightBlue", "lightBlue", "lightBlue", "lightBlue", "blue", "blue"],
];
DDJ1000Custom.modeNote = {hotcue: 0x1B, beatjump: 0x20};
DDJ1000Custom.state = {};
DDJ1000Custom.timers = {};

DDJ1000Custom.deckOf = function(group) {
    var m = /\[Channel(\d)\]/.exec(group);
    return m ? parseInt(m[1], 10) : 1;
};

DDJ1000Custom.init = function() {
    engine.setValue("[EffectRack1_EffectUnit1]", "enabled", 1);
    DDJ1000Custom.fxSetOn(0);
    engine.makeConnection("[EffectRack1_EffectUnit1_Effect1]", "enabled", DDJ1000Custom.fxLed);
    DDJ1000Custom.fxLed(0);
    for (var deck = 1; deck <= 4; deck++) {
        DDJ1000Custom.state[deck] = {mode: "hotcue", page: 0, lastToggle: 0};
        DDJ1000Custom.watch(deck);
    }
    engine.beginTimer(500, function() {
        for (var d = 1; d <= 4; d++) { DDJ1000Custom.paint(d); }
    }, true);
};

DDJ1000Custom.shutdown = function() {};

// The rest of the mapping relights the pads whenever hot cues change or a
// track loads. In beat jump mode, put our colours back straight after.
DDJ1000Custom.watch = function(deck) {
    var group = "[Channel" + deck + "]";
    var later = function() {
        DDJ1000Custom.repaintSoon(deck);
    };
    for (var n = 1; n <= 8; n++) {
        engine.makeConnection(group, "hotcue_" + n + "_status", later);
        engine.makeConnection(group, "hotcue_" + n + "_color", function() {
            DDJ1000Custom.cueColourChanged(deck);
        });
    }
    engine.makeConnection(group, "track_loaded", later);
};

DDJ1000Custom.repaintSoon = function(deck) {
    if (DDJ1000Custom.state[deck].mode !== "beatjump" || DDJ1000Custom.timers[deck]) {
        return;
    }
    DDJ1000Custom.timers[deck] = engine.beginTimer(30, function() {
        DDJ1000Custom.timers[deck] = 0;
        DDJ1000Custom.paint(deck);
    }, true);
};

DDJ1000Custom.paint = function(deck) {
    var st = DDJ1000Custom.state[deck];
    var group = "[Channel" + deck + "]";
    var c = DDJ1000Custom.colors;
    var padStatus = 0x97 + (deck - 1) * 2;
    var buttonStatus = 0x90 + (deck - 1);
    for (var p = 0; p < 8; p++) {
        if (st.mode === "beatjump") {
            var color = c[DDJ1000Custom.layout[st.page][p]];
            midi.sendShortMsg(padStatus, p, color);
            midi.sendShortMsg(padStatus, 0x20 + p, color);
        } else {
            var set = engine.getValue(group, "hotcue_" + (p + 1) + "_status") > 0;
            midi.sendShortMsg(padStatus, p, set ? DDJ1000Custom.cueColor(group, p + 1) : c.off);
        }
    }
    midi.sendShortMsg(buttonStatus, DDJ1000Custom.modeNote.hotcue, st.mode === "hotcue" ? 0x7F : 0x00);
    midi.sendShortMsg(buttonStatus, DDJ1000Custom.modeNote.beatjump, st.mode === "beatjump" ? 0x7F : 0x00);
};

DDJ1000Custom.setMode = function(group, mode) {
    var deck = DDJ1000Custom.deckOf(group);
    DDJ1000Custom.state[deck].mode = mode;
    DDJ1000Custom.paint(deck);
};

DDJ1000Custom.hotcueMode = function(channel, control, value, status, group) {
    if (value > 0) {
        DDJ1000Custom.setMode(group, "hotcue");
    }
};

DDJ1000Custom.beatJumpMode = function(channel, control, value, status, group) {
    if (value > 0) {
        DDJ1000Custom.setMode(group, "beatjump");
    }
};

// Either page button flips between page 1 and page 2. A press that arrives
// twice within 150 ms only counts once.
DDJ1000Custom.togglePage = function(group, status, value) {
    if ((status & 0xF0) !== 0x90 || value === 0) {
        return;
    }
    var deck = DDJ1000Custom.deckOf(group);
    var st = DDJ1000Custom.state[deck];
    var now = Date.now();
    if (st.mode !== "beatjump" || now - st.lastToggle < 150) {
        return;
    }
    st.lastToggle = now;
    st.page = 1 - st.page;
    DDJ1000Custom.paint(deck);
};

DDJ1000Custom.pageLeft = function(channel, control, value, status, group) {
    DDJ1000Custom.togglePage(group, status, value);
};

DDJ1000Custom.pageRight = function(channel, control, value, status, group) {
    DDJ1000Custom.togglePage(group, status, value);
};

DDJ1000Custom.pad = function(channel, control, value, status, group) {
    var deck = DDJ1000Custom.deckOf(group);
    var st = DDJ1000Custom.state[deck];
    var p = control & 0x07;
    var pressed = (status & 0xF0) === 0x90 && value > 0;
    // Notes 0x20-0x27 are the DDJ's own beat jump mode.
    if ((control & 0xF8) === 0x20 && st.mode !== "beatjump") {
        st.mode = "beatjump";
        DDJ1000Custom.paint(deck);
    }
    if (st.mode === "beatjump") {
        if (pressed) {
            var dir = p % 2 === 0 ? "backward" : "forward";
            var key = "beatjump_" + DDJ1000Custom.sizes[st.page][p] + "_" + dir;
            engine.setValue(group, key, 1);
            engine.setValue(group, key, 0);
        }
        return;
    }
    engine.setValue(group, "hotcue_" + (p + 1) + "_activate", pressed ? 1 : 0);
};

// SHIFT + browse: right turn zooms in, left zooms out, all four decks together.
DDJ1000Custom.zoom = function(channel, control, value) {
    var step = value < 64 ? -0.5 : 0.5;
    var zoom = engine.getValue("[Channel1]", "waveform_zoom") + step;
    zoom = Math.max(1, Math.min(DDJ1000Custom.zoomWidest(), zoom));
    for (var d = 1; d <= 4; d++) {
        engine.setValue("[Channel" + d + "]", "waveform_zoom", zoom);
    }
};

// -- hot cue colours (Pioneered) -------------------------------------------
// Mixxx gives each hot cue an RGB colour (rekordbox's colours for imported
// cues). The pads and the jog screens take a number from the DDJ's palette,
// so every colour the library uses is listed here; any other colour gets the
// nearest of these. 0x000000 is a cue with no colour, which is how rekordbox
// memory cues come in.
DDJ1000Custom.cueColorTable = {
    0x000000: 127, // no colour: dim white
    0xff0017: 43,  // red
    0xff0000: 43,  // red
    0xc02626: 43,  // Mixxx red
    0xff0045: 44,  // raspberry
    0xff00a1: 52,  // hot pink
    0xce359e: 50,  // Mixxx pink
    0xb300ff: 55,  // purple
    0x6823b6: 56,  // Mixxx purple
    0x4d00ff: 57,  // violet
    0x1a00ff: 59,  // blue-violet
    0x0000ff: 62,  // blue
    0x173ba2: 1,   // Mixxx navy
    0x00c4ff: 8,   // sky blue
    0x00e0ff: 11,  // cyan
    0x1dbebd: 16,  // Mixxx teal
    0x00ff30: 22,  // green
    0x1fad26: 22,  // Mixxx green
    0x1aff00: 24,  // green
    0x33ff00: 27,  // lime
    0xffe800: 32,  // yellow
    0xfac313: 34,  // Mixxx gold
    0xff8c00: 37,  // orange
    0xff8000: 38,  // orange (also loops)
    0xf8821a: 38,  // Mixxx orange
    0xff5e00: 40,  // red-orange
};

DDJ1000Custom.hsv = function(rgb) {
    var r = ((rgb >> 16) & 0xFF) / 255;
    var g = ((rgb >> 8) & 0xFF) / 255;
    var b = (rgb & 0xFF) / 255;
    var max = Math.max(r, g, b);
    var d = max - Math.min(r, g, b);
    var h = 0;
    if (d > 0) {
        if (max === r) {
            h = ((g - b) / d) % 6;
        } else if (max === g) {
            h = (b - r) / d + 2;
        } else {
            h = (r - g) / d + 4;
        }
        h *= 60;
        if (h < 0) {
            h += 360;
        }
    }
    return {h: h, s: max > 0 ? d / max : 0, v: max};
};

// For a colour not in the table: the table entry closest in hue, saturation
// and brightness. Near-black counts as no colour, near-grey as white.
DDJ1000Custom.nearestPadColor = function(rgb) {
    var table = DDJ1000Custom.cueColorTable;
    var c = DDJ1000Custom.hsv(rgb);
    if (c.v < 0.15) {
        return table[0];
    }
    if (c.s < 0.25) {
        return 64;
    }
    var best = 64;
    var bestDistance = Infinity;
    for (var key in table) {
        var k = parseInt(key, 10);
        if (k === 0) {
            continue;
        }
        var a = DDJ1000Custom.hsv(k);
        var dh = Math.abs(a.h - c.h);
        if (dh > 180) {
            dh = 360 - dh;
        }
        var distance = dh + 60 * Math.abs(a.s - c.s) + 60 * Math.abs(a.v - c.v);
        if (distance < bestDistance) {
            bestDistance = distance;
            best = table[key];
        }
    }
    return best;
};

// The palette number for hot cue n of a deck.
DDJ1000Custom.cueColor = function(group, n) {
    var rgb = engine.getValue(group, "hotcue_" + n + "_color");
    rgb = rgb > 0 ? rgb & 0xFFFFFF : 0;
    var table = DDJ1000Custom.cueColorTable;
    if (table.hasOwnProperty(rgb)) {
        return table[rgb];
    }
    return DDJ1000Custom.nearestPadColor(rgb);
};

DDJ1000Custom.cueColourChanged = function(deck) {
    if (DDJ1000Custom.state[deck].mode === "hotcue") {
        DDJ1000Custom.paint(deck);
    } else {
        DDJ1000Custom.repaintSoon(deck);
    }
};

// -- Beat FX (Pioneered) ---------------------------------------------------
// The selector reports which of its 14 positions it sits in (notes 0x20-0x2D),
// so each position loads that number in Mixxx's chain preset list outright --
// no stepping, so nothing can drift. Numbers past the end of the list are
// ignored by Mixxx. ON/OFF (note 0x46) switches the effect unit on and off;
// the channel selector routes it (bound directly in the mapping file).


DDJ1000Custom.fxLed = function(value) {
    midi.sendShortMsg(0x94, 0x46, value > 0 ? 0x7F : 0x00);
};

DDJ1000Custom.fxReport = function() {
    var u = "[EffectRack1_EffectUnit1]";
    var parts = ["enabled=" + engine.getValue(u, "enabled"),
        "mix=" + engine.getValue(u, "mix").toFixed(2),
        "preset=" + engine.getValue(u, "loaded_chain_preset")];
    for (var d = 1; d <= 4; d++) {
        parts.push("ch" + d + "=" + engine.getValue(u, "group_[Channel" + d + "]_enable"));
    }
    parts.push("mst=" + engine.getValue(u, "group_[Master]_enable"));
    for (var e = 1; e <= 3; e++) {
        var s = "[EffectRack1_EffectUnit1_Effect" + e + "]";
        parts.push("e" + e + "=" + engine.getValue(s, "loaded") + "/" + engine.getValue(s, "enabled"));
    }
    print("DDJ fx: " + parts.join(" "));
};

// -- Beat FX, second pass (Pioneered) --------------------------------------
// Mixxx has two on/off layers: the effect unit, and each of the up to three
// effects inside it. The effects inside start switched off every time Mixxx
// starts, so ON/OFF drives those, all three together, and the unit itself is
// simply left on.

// The channel selector reports the position it sits in (notes 0x10-0x16), so
// the routing is set outright: that deck (or the master) on, every other one
// off. Bound straight to Mixxx's routing buttons it only flipped them, so it
// could end up backwards or on two decks. MIC and SP switch Mixxx's routing
// off: the DDJ puts its own effect on the microphone.
DDJ1000Custom.fxTargets = ["[Channel1]", "[Channel2]", "[Channel3]", "[Channel4]", "[Master]"];


// -- Beat FX, third pass (Pioneered) ----------------------------------------
DDJ1000Custom.fxFirstPreset = 1;  // Mixxx's list starts with an empty "---" entry
DDJ1000Custom.fxPosition = 0;     // where the effect selector points, 0-13
DDJ1000Custom.fxOn = false;       // what the DDJ's ON/OFF latch last said

DDJ1000Custom.fxSetOn = function(on) {
    for (var e = 1; e <= 4; e++) {
        engine.setValue("[EffectRack1_EffectUnit1_Effect" + e + "]", "enabled", on ? 1 : 0);
    }
};

DDJ1000Custom.fxSelect = function(channel, control, value, status) {
    if ((status & 0xF0) !== 0x90 || value === 0) {
        return;
    }
    DDJ1000Custom.fxPosition = control - 0x20;
    engine.setValue("[EffectRack1_EffectUnit1]", "loaded_chain_preset",
        DDJ1000Custom.fxPosition + DDJ1000Custom.fxFirstPreset);
    // a newly loaded effect keeps the state the ON/OFF button is in
    engine.beginTimer(150, function() {
        DDJ1000Custom.fxSetOn(DDJ1000Custom.fxOn);
    }, true);
    // tell the DDJ which effect is chosen, for its own little screen
    for (var i = 0; i < 14; i++) {
        midi.sendShortMsg(0x94, 0x20 + i, i === DDJ1000Custom.fxPosition ? 0x7F : 0x00);
    }
};

// The DDJ's ON/OFF is a latch with its own blinking light: it sends "on" at
// one press and "off" at the next. So follow what it says instead of flipping.
DDJ1000Custom.fxOnOff = function(channel, control, value, status) {
    DDJ1000Custom.fxOn = ((status & 0xF0) === 0x90 && value > 0);
    DDJ1000Custom.fxSetOn(DDJ1000Custom.fxOn);
};

DDJ1000Custom.fxChannel = function(channel, control, value, status) {
    if ((status & 0xF0) !== 0x90 || value === 0) {
        return;
    }
    for (var i = 0; i < DDJ1000Custom.fxTargets.length; i++) {
        engine.setValue("[EffectRack1_EffectUnit1]",
            "group_" + DDJ1000Custom.fxTargets[i] + "_enable",
            control === 0x10 + i ? 1 : 0);
    }
    for (var n = 0; n < 7; n++) {
        midi.sendShortMsg(0x94, 0x10 + n, control === 0x10 + n ? 0x7F : 0x00);
    }
};

// BEAT < and >: halve or double the beat length of the chosen effect.
// Per selector position: [effect slot, knob number, kind, lowest, highest].
// "time" is a length in beats; "rate" is the other way up (cycles per beat),
// so a longer beat means a lower rate.
DDJ1000Custom.fxBeatRules = {
    0:  [1, 1, "time", 0.125, 2],   // 01 LOW CUT ECHO
    1:  [1, 1, "time", 0.125, 2],   // 02 ECHO
    2:  [1, 1, "time", 0.125, 2],   // 03 MT DELAY
    3:  [1, 1, "time", 0.125, 2],   // 04 SPIRAL
    5:  [1, 2, "rate", 0.25, 8],    // 06 TRANS
    6:  [1, 1, "time", 0.25, 16],   // 07 ENIGMA JET
    7:  [1, 1, "time", 0.25, 16],   // 08 FLANGER
    8:  [1, 1, "time", 0.25, 4],    // 09 PHASER
    10: [1, 1, "time", 0.125, 2],   // 11 SLIP ROLL
    11: [1, 1, "time", 0.125, 2],   // 12 ROLL
    12: [1, 1, "time", 0.25, 4],    // 13 MOBIUS SAW
    13: [1, 2, "rate", 0.25, 8]     // 14 MOBIUS TRI
};

DDJ1000Custom.fxBeat = function(channel, control, value, status) {
    if ((status & 0xF0) !== 0x90 || value === 0) {
        return;
    }
    var rule = DDJ1000Custom.fxBeatRules[DDJ1000Custom.fxPosition];
    if (!rule) {
        return;  // reverb and pitch have no beat length
    }
    var group = "[EffectRack1_EffectUnit1_Effect" + rule[0] + "]";
    var key = "parameter" + rule[1];
    var longer = (control === 0x4B);
    var up = (rule[2] === "time") ? longer : !longer;
    var next = engine.getValue(group, key) * (up ? 2 : 0.5);
    engine.setValue(group, key, Math.min(rule[4], Math.max(rule[3], next)));
};

// -- Beat FX: SLIP ROLL and ROLL as real loop rolls (Pioneered) --------------
// Mixxx's Glitch effect made a poor roll. Its own loop roll is the real thing:
// the deck repeats a slice while the track runs on underneath, and picks up
// where it would have been when the roll ends. At these two selector
// positions ON/OFF holds a loop roll on the chosen deck (every playing deck
// on MST) and the effect unit stays out of it. BEAT < > change the slice.
DDJ1000Custom.fxRollSizes = {10: 0.5, 11: 0.25};  // selector position: beats
DDJ1000Custom.fxRollSteps = [0.0625, 0.125, 0.25, 0.5, 1, 2, 4];
DDJ1000Custom.fxRollHeld = [];
DDJ1000Custom.fxChan = -1;  // 0-3 decks, 4 master, anything else none

DDJ1000Custom.fxIsRoll = function() {
    return DDJ1000Custom.fxRollSizes[DDJ1000Custom.fxPosition] !== undefined;
};

DDJ1000Custom.fxRollApply = function() {
    var held = DDJ1000Custom.fxRollHeld;
    for (var i = 0; i < held.length; i++) {
        engine.setValue(held[i][0], held[i][1], 0);
    }
    DDJ1000Custom.fxRollHeld = [];
    if (!DDJ1000Custom.fxIsRoll() || !DDJ1000Custom.fxOn) {
        return;
    }
    var key = "beatlooproll_" + DDJ1000Custom.fxRollSizes[DDJ1000Custom.fxPosition] + "_activate";
    for (var d = 1; d <= 4; d++) {
        var group = "[Channel" + d + "]";
        var chosen = (DDJ1000Custom.fxChan === d - 1) ||
            (DDJ1000Custom.fxChan === 4 && engine.getValue(group, "play") > 0);
        if (chosen) {
            engine.setValue(group, key, 1);
            DDJ1000Custom.fxRollHeld.push([group, key]);
        }
    }
};

(function() {
    var setOn = DDJ1000Custom.fxSetOn;
    var select = DDJ1000Custom.fxSelect;
    var onOff = DDJ1000Custom.fxOnOff;
    var chan = DDJ1000Custom.fxChannel;
    var beat = DDJ1000Custom.fxBeat;
    var pressed = function(value, status) {
        return (status & 0xF0) === 0x90 && value > 0;
    };
    DDJ1000Custom.fxSetOn = function(on) {
        setOn(on && !DDJ1000Custom.fxIsRoll());
    };
    DDJ1000Custom.fxSelect = function(channel, control, value, status, group) {
        select(channel, control, value, status, group);
        if (pressed(value, status)) {
            DDJ1000Custom.fxSetOn(DDJ1000Custom.fxOn);
            DDJ1000Custom.fxRollApply();
        }
    };
    DDJ1000Custom.fxOnOff = function(channel, control, value, status, group) {
        onOff(channel, control, value, status, group);
        DDJ1000Custom.fxRollApply();
    };
    DDJ1000Custom.fxChannel = function(channel, control, value, status, group) {
        chan(channel, control, value, status, group);
        if (pressed(value, status)) {
            DDJ1000Custom.fxChan = control - 0x10;
            DDJ1000Custom.fxRollApply();
        }
    };
    DDJ1000Custom.fxBeat = function(channel, control, value, status, group) {
        if (!DDJ1000Custom.fxIsRoll()) {
            beat(channel, control, value, status, group);
            return;
        }
        if (!pressed(value, status)) {
            return;
        }
        var steps = DDJ1000Custom.fxRollSteps;
        var at = steps.indexOf(DDJ1000Custom.fxRollSizes[DDJ1000Custom.fxPosition]);
        at = Math.max(0, Math.min(steps.length - 1, at + (control === 0x4B ? 1 : -1)));
        DDJ1000Custom.fxRollSizes[DDJ1000Custom.fxPosition] = steps[at];
        DDJ1000Custom.fxRollApply();
    };
})();

// -- Browse knob debounce (Pioneered) ----------------------------------------
DDJ1000Custom.debTurnMs = 25;   // ignore a second turn step this soon after one
DDJ1000Custom.debPushMs = 250;  // ignore a second push this soon after one
DDJ1000Custom.debLast = {};
DDJ1000Custom.deb_B6_40 = function(channel, control, value, status, group) {
    var now = Date.now();
    if (now - (DDJ1000Custom.debLast.deb_B6_40 || 0) < DDJ1000Custom.debTurnMs) {
        return;
    }
    DDJ1000Custom.debLast.deb_B6_40 = now;
    PioneerDDJ1000.browse(channel, control, value, status, group);
};
DDJ1000Custom.deb_96_46 = function(channel, control, value, status, group) {
    var now = Date.now();
    if (value > 0) {
        if (now - (DDJ1000Custom.debLast.deb_96_46 || 0) < DDJ1000Custom.debPushMs) {
            return;
        }
        DDJ1000Custom.debLast.deb_96_46 = now;
    }
    PioneerDDJ1000.loadDeck1(channel, control, value, status, group);
};
DDJ1000Custom.deb_96_41 = function(channel, control, value, status, group) {
    var now = Date.now();
    if (value > 0) {
        if (now - (DDJ1000Custom.debLast.deb_96_41 || 0) < DDJ1000Custom.debPushMs) {
            return;
        }
        DDJ1000Custom.debLast.deb_96_41 = now;
    }
    PioneerDDJ1000.browsePress(channel, control, value, status, group);
};

// Pioneered: the furthest zoom, set on the Pioneered preferences page.
DDJ1000Custom.zoomWidest = function() {
    var widest = engine.getValue("[Pioneered]", "zoom_widest");
    return widest >= 1 ? widest : 10;
};

// -- Tempo faders (Pioneered) ------------------------------------------------
// Each fader's 14-bit position arrives in two messages; the move is acted on
// when the fine half lands.
//  * The sync master's fader, and any fader with sync off, is absolute -- the
//    position is the tempo -- but only once it has caught: after the tempo
//    has been changed some other way (a new master, the other fader, sync, a
//    range change), it does nothing until it passes through the current tempo.
//  * A synced deck that is not the master moves the shared tempo relatively,
//    by as much as the master's fader would, so it never jumps.
DDJ1000Custom.tempo = {msb: [], pos: [], caught: [], lastSet: []};
DDJ1000Custom.tempoRanges = [0.06, 0.12, 0.18, 1.0]; // the last is WIDE

DDJ1000Custom.syncLeader = function() {
    for (var d = 1; d <= 4; d++) {
        var group = "[Channel" + d + "]";
        if (engine.getValue(group, "sync_enabled") > 0 && engine.getValue(group, "sync_leader") > 0) {
            return group;
        }
    }
    return null;
};

DDJ1000Custom.tempoMsb = function(channel, control, value, status) {
    DDJ1000Custom.tempo.msb[status & 0x0F] = value;
};

DDJ1000Custom.tempoLsb = function(channel, control, value, status, group) {
    var i = status & 0x0F;
    var pos = (((DDJ1000Custom.tempo.msb[i] || 0) << 7) | value) / 16383;
    DDJ1000Custom.tempoMove(i, group, pos);
};

DDJ1000Custom.tempoMove = function(i, group, pos) {
    var t = DDJ1000Custom.tempo;
    var last = t.pos[i];
    t.pos[i] = pos;
    if (last === undefined) {
        return; // the first report only says where the fader is
    }
    var leader = DDJ1000Custom.syncLeader();
    if (leader && leader !== group && engine.getValue(group, "sync_enabled") > 0) {
        var shared = engine.getParameter(leader, "rate") + (pos - last);
        engine.setParameter(leader, "rate", Math.max(0, Math.min(1, shared)));
        t.caught[i] = false;
        return;
    }
    var current = engine.getParameter(group, "rate");
    if (t.caught[i] && Math.abs(current - t.lastSet[i]) > 0.001) {
        t.caught[i] = false; // the tempo was changed some other way
    }
    if (!t.caught[i]) {
        var crossed = (last - current) * (pos - current) <= 0;
        if (!crossed && Math.abs(pos - current) > 0.003) {
            return;
        }
        t.caught[i] = true;
    }
    engine.setParameter(group, "rate", pos);
    t.lastSet[i] = engine.getParameter(group, "rate");
};

// SHIFT + MASTER TEMPO: +-6% -> +-12% -> +-18% -> WIDE (+-100%), keeping the
// BPM where it is; the fader then has to catch it.
DDJ1000Custom.tempoRange = function(channel, control, value, status, group) {
    if (!value) {
        return;
    }
    var ranges = DDJ1000Custom.tempoRanges;
    var range = engine.getValue(group, "rateRange");
    var next = ranges[0];
    for (var k = 0; k < ranges.length; k++) {
        if (ranges[k] > range + 0.001) {
            next = ranges[k];
            break;
        }
    }
    var offset = engine.getValue(group, "rate") * range; // how far off normal speed
    engine.setValue(group, "rateRange", next);
    engine.setValue(group, "rate", Math.max(-1, Math.min(1, offset / next)));
    DDJ1000Custom.tempo.caught[status & 0x0F] = false;
};

// Pioneered: a track loaded onto a synced deck -- or a deck switched into sync
// -- that needs more speed change than its range allows widens the range to
// the first one that fits and syncs again. Half and double time count as a
// match, the way Mixxx's sync treats them. Starts when the mapping loads.
DDJ1000Custom.widenForSync = function(group) {
    if (engine.getValue(group, "sync_enabled") <= 0) {
        return;
    }
    var leader = DDJ1000Custom.syncLeader();
    var fileBpm = engine.getValue(group, "file_bpm");
    if (!leader || leader === group || fileBpm <= 0) {
        return;
    }
    var ratio = engine.getValue(leader, "bpm") / fileBpm;
    var need = Math.min(Math.abs(ratio - 1), Math.abs(ratio * 2 - 1), Math.abs(ratio / 2 - 1));
    if (need <= engine.getValue(group, "rateRange")) {
        return;
    }
    var ranges = DDJ1000Custom.tempoRanges;
    var next = ranges[ranges.length - 1];
    for (var k = 0; k < ranges.length; k++) {
        if (ranges[k] >= need) {
            next = ranges[k];
            break;
        }
    }
    engine.setValue(group, "rateRange", next);
    engine.setValue(group, "beatsync_tempo", 1);
    DDJ1000Custom.tempo.caught[parseInt(group.substr(8), 10) - 1] = false;
};

DDJ1000Custom.widenWatch = [];
for (var widenDeck = 1; widenDeck <= 4; widenDeck++) {
    (function(group) {
        var later = function(value) {
            if (value > 0) {
                engine.beginTimer(250, function() {
                    DDJ1000Custom.widenForSync(group);
                }, true);
            }
        };
        DDJ1000Custom.widenWatch.push(engine.makeConnection(group, "track_loaded", later));
        DDJ1000Custom.widenWatch.push(engine.makeConnection(group, "sync_enabled", later));
    })("[Channel" + widenDeck + "]");
}

// -- Color FX (Pioneered) -----------------------------------------------------
// FILTER, PITCH, NOISE and DUB ECHO each load their own quick-effect preset
// (CFX Filter, CFX Pitch, CFX Crush, CFX Echo -- first in the list, in that
// order, put there by the colorfx command) into all four channels. The board
// latches these buttons itself and reports the result: a note with value 127
// when a button comes on, a note off when it goes off (pressed again, or because
// another button was pressed). Mixxx just follows that, so the effect always
// matches the blinking light. Off parks the quick effects at their neutral
// middle and ignores the COLOR knobs.
DDJ1000Custom.colorFxNotes = {3: 0, 1: 1, 2: 2, 0: 3}; // note -> FILTER, PITCH, NOISE, DUB ECHO
DDJ1000Custom.colorFxNames = ["FILTER", "PITCH", "NOISE", "DUB ECHO"];
DDJ1000Custom.colorFxSelected = -1;
DDJ1000Custom.colorCurves = [1.8, 1.2, 1.0, 1.8]; // higher = gentler start
DDJ1000Custom.colorReach = [1.0, 1.0, 0.75, 0.7]; // how far the knob's end goes
DDJ1000Custom.colorDeadzone = 0.03;
DDJ1000Custom.crushHoldFrom = 0.5; // NOISE: crunch stops building halfway out each side
DDJ1000Custom.crushMax = 0.57;     // NOISE: how strong the crunch gets at its peak
DDJ1000Custom.crushEndRatio = 0.8; // NOISE: crunch at the knob's end, as a share of the peak
DDJ1000Custom.colorMsb = {};
DDJ1000Custom.colorPos = {};

DDJ1000Custom.colorGroup = function(d) {
    return "[QuickEffectRack1_[Channel" + d + "]]";
};

DDJ1000Custom.colorPush = function(group) {
    var slot = DDJ1000Custom.colorFxSelected;
    if (slot < 0) {
        engine.setValue(group, "super1", 0.5);
        return;
    }
    var pos = DDJ1000Custom.colorPos[group] || 0;
    if (slot === 2) {
        // NOISE: the crusher (effect 1) and the filter (effect 2) on separate
        // curves. The crunch builds to its full amount crushHoldFrom of the way
        // out and holds there; the filter keeps going to the end of the knob.
        var a = Math.abs(pos);
        var sign = pos < 0 ? -1 : 1;
        var h = DDJ1000Custom.crushHoldFrom;
        var crush = a <= h ? a / h : 1 - (1 - DDJ1000Custom.crushEndRatio) * (a - h) / (1 - h);
        crush *= DDJ1000Custom.crushMax;
        var filt = a * DDJ1000Custom.colorReach[2];
        var unit = group.slice(0, -1);
        engine.setValue(group, "super1", 0.5);
        engine.setValue(unit + "_Effect1]", "meta", 0.5 + sign * crush / 2);
        engine.setValue(unit + "_Effect2]", "meta", 0.5 + sign * filt / 2);
        return;
    }
    var shaped = Math.pow(Math.abs(pos), DDJ1000Custom.colorCurves[slot]) * DDJ1000Custom.colorReach[slot];
    engine.setValue(group, "super1", 0.5 + (pos < 0 ? -shaped : shaped) / 2);
};

DDJ1000Custom.colorFxSet = function(slot) {
    if (DDJ1000Custom.colorPresetBase === undefined) {
        DDJ1000Custom.colorPresetBase = engine.getValue(DDJ1000Custom.colorGroup(1), "loaded_chain_preset");
    }
    DDJ1000Custom.colorFxSelected = slot;
    for (var d = 1; d <= 4; d++) {
        var group = DDJ1000Custom.colorGroup(d);
        engine.softTakeover(group, "super1", false);
        if (slot >= 0) {
            engine.setValue(group, "loaded_chain_preset", DDJ1000Custom.colorPresetBase + slot);
        }
        DDJ1000Custom.colorPush(group);
    }
    // A preset loads a moment later and resets its knob, so set it again then.
    engine.beginTimer(250, function() {
        for (var d = 1; d <= 4; d++) {
            DDJ1000Custom.colorPush(DDJ1000Custom.colorGroup(d));
        }
    }, true);
    console.warn("Pioneered Color FX: " + (slot < 0 ? "off" : DDJ1000Custom.colorFxNames[slot]));
    // Set the board's lights (and with them its own on/off memory) to match,
    // so a button left on from before a restart can't keep the board out of step.
    for (var note in DDJ1000Custom.colorFxNotes) {
        midi.sendShortMsg(0x96, parseInt(note, 10), DDJ1000Custom.colorFxNotes[note] === slot ? 0x7F : 0x00);
    }
};

DDJ1000Custom.colorFxButton = function(channel, control, value) {
    var slot = DDJ1000Custom.colorFxNotes[control];
    if (slot === undefined) {
        return;
    }
    if (value > 0) {
        if (slot !== DDJ1000Custom.colorFxSelected) {
            DDJ1000Custom.colorFxSet(slot);
        }
    } else if (slot === DDJ1000Custom.colorFxSelected) {
        DDJ1000Custom.colorFxSet(-1);
    }
};

DDJ1000Custom.colorKnobMsb = function(channel, control, value) {
    DDJ1000Custom.colorMsb[control] = value;
};

DDJ1000Custom.colorKnobLsb = function(channel, control, value, status, group) {
    var msb = DDJ1000Custom.colorMsb[control - 0x20];
    if (msb === undefined) {
        return;
    }
    var x = ((msb << 7) | value) / 16383 * 2 - 1;
    var a = Math.abs(x);
    var dz = DDJ1000Custom.colorDeadzone;
    var pos = a <= dz ? 0 : (a - dz) / (1 - dz);
    DDJ1000Custom.colorPos[group] = x < 0 ? -pos : pos;
    DDJ1000Custom.colorPush(group);
};

engine.beginTimer(4000, function() {
    DDJ1000Custom.colorPresetBase = engine.getValue(DDJ1000Custom.colorGroup(1), "loaded_chain_preset");
    DDJ1000Custom.colorFxSet(-1); // start off, as the board does
}, true);

// -- Color FX, all-in-one chain (Pioneered) ----------------------------------
// Every deck's quick effect is the CFX All chain: effect 1 Moog filter, 2 pitch,
// 3 crusher, 4 the DUB ECHO effect, all loaded once at start. The buttons turn
// effects on and off instead of loading presets, so changing effect never
// rebuilds anything. NOISE is the crusher plus the filter. Each effect's own
// knob is driven directly; the chain's knob stays at the middle.
DDJ1000Custom.colorUses = [[1], [2], [3, 1], [4]]; // effects each button uses

DDJ1000Custom.colorMeta = function(group, effect, value) {
    engine.setValue(group.slice(0, -1) + "_Effect" + effect + "]", "meta", value);
};

DDJ1000Custom.colorPush = function(group) {
    var slot = DDJ1000Custom.colorFxSelected;
    if (slot < 0) {
        return;
    }
    var pos = DDJ1000Custom.colorPos[group] || 0;
    var a = Math.abs(pos);
    var sign = pos < 0 ? -1 : 1;
    if (slot === 2) {
        var h = DDJ1000Custom.crushHoldFrom;
        var crush = a <= h ? a / h : 1 - (1 - DDJ1000Custom.crushEndRatio) * (a - h) / (1 - h);
        DDJ1000Custom.colorMeta(group, 2, 0.5 + sign * crush * DDJ1000Custom.crushMax / 2);
        DDJ1000Custom.colorMeta(group, 3, 0.5 + sign * a * DDJ1000Custom.colorReach[2] / 2);
        return;
    }
    var shaped = Math.pow(a, DDJ1000Custom.colorCurves[slot]) * DDJ1000Custom.colorReach[slot];
    DDJ1000Custom.colorMeta(group, DDJ1000Custom.colorUses[slot][0], 0.5 + sign * shaped / 2);
};

DDJ1000Custom.colorFxSet = function(slot) {
    DDJ1000Custom.colorFxSelected = slot;
    var uses = slot < 0 ? [] : DDJ1000Custom.colorUses[slot];
    for (var d = 1; d <= 4; d++) {
        var group = DDJ1000Custom.colorGroup(d);
        engine.softTakeover(group, "super1", false);
        engine.setValue(group, "super1", 0.5);
        engine.setValue(group, "enabled", 1);
        for (var e = 1; e <= 4; e++) {
            DDJ1000Custom.colorMeta(group, e, 0.5);
            engine.setValue(group.slice(0, -1) + "_Effect" + e + "]", "enabled", uses.indexOf(e) >= 0 ? 1 : 0);
        }
        DDJ1000Custom.colorPush(group);
    }
    console.warn("Pioneered Color FX: " + (slot < 0 ? "off" : DDJ1000Custom.colorFxNames[slot]));
    for (var note in DDJ1000Custom.colorFxNotes) {
        midi.sendShortMsg(0x96, parseInt(note, 10), DDJ1000Custom.colorFxNotes[note] === slot ? 0x7F : 0x00);
    }
};

// -- Color FX: PITCH blends in and out (Pioneered) ---------------------------
// The pitch shifter runs slightly behind the dry sound, so switching it straight
// in or out jumps the beat. Its blend setting (parameter 3, added to Mixxx's
// pitch shifter) glides over about 0.1 s: PITCH switches on at blend 0, warms
// up, then blends in; switching away blends it out before switching it off.
DDJ1000Custom.pitchBlendParam = "parameter3";

DDJ1000Custom.colorFxSet = function(slot) {
    var prev = DDJ1000Custom.colorFxSelected;
    DDJ1000Custom.colorFxSelected = slot;
    var uses = slot < 0 ? [] : DDJ1000Custom.colorUses[slot];
    var pitchOn = uses.indexOf(2) >= 0;
    var pitchWasOn = prev >= 0 && DDJ1000Custom.colorUses[prev].indexOf(2) >= 0;
    for (var d = 1; d <= 4; d++) {
        var group = DDJ1000Custom.colorGroup(d);
        var unit = group.slice(0, -1);
        var pitch = unit + "_Effect2]";
        engine.softTakeover(group, "super1", false);
        engine.setValue(group, "super1", 0.5);
        engine.setValue(group, "enabled", 1);
        for (var e = 1; e <= 4; e++) {
            if (e !== 2) {
                DDJ1000Custom.colorMeta(group, e, 0.5);
                engine.setValue(unit + "_Effect" + e + "]", "enabled", uses.indexOf(e) >= 0 ? 1 : 0);
            }
        }
        if (pitchOn && !pitchWasOn) {
            DDJ1000Custom.colorMeta(group, 2, 0.5);
            engine.setValue(pitch, DDJ1000Custom.pitchBlendParam, 0);
            engine.setValue(pitch, "enabled", 1);
        } else if (!pitchOn && pitchWasOn) {
            engine.setValue(pitch, DDJ1000Custom.pitchBlendParam, 0);
        } else if (!pitchOn) {
            engine.setValue(pitch, "enabled", 0);
        }
        DDJ1000Custom.colorPush(group);
    }
    if (pitchOn && !pitchWasOn) {
        engine.beginTimer(150, function() {
            if (DDJ1000Custom.colorFxSelected === 1) {
                for (var d = 1; d <= 4; d++) {
                    engine.setValue(DDJ1000Custom.colorGroup(d).slice(0, -1) + "_Effect2]", DDJ1000Custom.pitchBlendParam, 1);
                }
            }
        }, true);
    } else if (!pitchOn && pitchWasOn) {
        engine.beginTimer(200, function() {
            if (DDJ1000Custom.colorFxSelected !== 1) {
                for (var d = 1; d <= 4; d++) {
                    var group = DDJ1000Custom.colorGroup(d);
                    engine.setValue(group.slice(0, -1) + "_Effect2]", "enabled", 0);
                    DDJ1000Custom.colorMeta(group, 2, 0.5);
                }
            }
        }, true);
    }
    console.warn("Pioneered Color FX: " + (slot < 0 ? "off" : DDJ1000Custom.colorFxNames[slot]));
    for (var note in DDJ1000Custom.colorFxNotes) {
        midi.sendShortMsg(0x96, parseInt(note, 10), DDJ1000Custom.colorFxNotes[note] === slot ? 0x7F : 0x00);
    }
};

// -- Color FX: PITCH through each deck's own key control (Pioneered) ---------
// The deck's key shifter reads the track ahead of the play position to cover
// its own delay, so it stays exactly in time with the waveform; a Color FX
// effect only sees the audio as it passes and can't. PITCH therefore bends each
// deck's key from where it was when PITCH came on, and puts it back on off.
DDJ1000Custom.colorUses[1] = [];
DDJ1000Custom.pitchBase = {};
DDJ1000Custom.pitchBaseParam = {};

DDJ1000Custom.quickDeckOf = function(group) {
    return group.substring("[QuickEffectRack1_".length, group.length - 1);
};

DDJ1000Custom.colorPushFx = DDJ1000Custom.colorPush;
DDJ1000Custom.colorPush = function(group) {
    if (DDJ1000Custom.colorFxSelected !== 1) {
        DDJ1000Custom.colorPushFx(group);
        return;
    }
    var deck = DDJ1000Custom.quickDeckOf(group);
    var pos = DDJ1000Custom.colorPos[group] || 0;
    var shaped = Math.pow(Math.abs(pos), DDJ1000Custom.colorCurves[1]) * DDJ1000Custom.colorReach[1];
    var base = DDJ1000Custom.pitchBaseParam[deck];
    base = base === undefined ? 0.5 : base;
    engine.setParameter(deck, "pitch_adjust", Math.max(0, Math.min(1, base + (pos < 0 ? -shaped : shaped) / 2)));
};

DDJ1000Custom.colorFxSet = function(slot) {
    var prev = DDJ1000Custom.colorFxSelected;
    var d, deck;
    if (slot === 1 && prev !== 1) {
        for (d = 1; d <= 4; d++) {
            deck = "[Channel" + d + "]";
            DDJ1000Custom.pitchBase[deck] = engine.getValue(deck, "pitch_adjust");
            DDJ1000Custom.pitchBaseParam[deck] = engine.getParameter(deck, "pitch_adjust");
        }
    }
    DDJ1000Custom.colorFxSelected = slot;
    if (prev === 1 && slot !== 1) {
        for (d = 1; d <= 4; d++) {
            deck = "[Channel" + d + "]";
            engine.setValue(deck, "pitch_adjust", DDJ1000Custom.pitchBase[deck] || 0);
        }
    }
    var uses = slot < 0 ? [] : DDJ1000Custom.colorUses[slot];
    for (d = 1; d <= 4; d++) {
        var group = DDJ1000Custom.colorGroup(d);
        var unit = group.slice(0, -1);
        engine.softTakeover(group, "super1", false);
        engine.setValue(group, "super1", 0.5);
        engine.setValue(group, "enabled", 1);
        for (var e = 1; e <= 4; e++) {
            DDJ1000Custom.colorMeta(group, e, 0.5);
            engine.setValue(unit + "_Effect" + e + "]", "enabled", uses.indexOf(e) >= 0 ? 1 : 0);
        }
        DDJ1000Custom.colorPush(group);
    }
    console.warn("Pioneered Color FX: " + (slot < 0 ? "off" : DDJ1000Custom.colorFxNames[slot]));
    for (var note in DDJ1000Custom.colorFxNotes) {
        midi.sendShortMsg(0x96, parseInt(note, 10), DDJ1000Custom.colorFxNotes[note] === slot ? 0x7F : 0x00);
    }
};

// NOISE: its crusher (effect 2) then its own filter (effect 3), as when it was tuned.
DDJ1000Custom.colorUses[2] = [2, 3];


// -- Headphones: MASTER CUE and the MIXING knob (Pioneered) ------------------
// MASTER CUE on: the MIXING knob blends cue (left) and master (right) in the
// headphones. MASTER CUE off: no master in the headphones at any knob position.
// Mixxx keeps the button's light in step; it starts off.
DDJ1000Custom.masterCue = false;
DDJ1000Custom.headMixKnob = 0; // -1 cue only .. +1 master only

DDJ1000Custom.headApply = function() {
    // The DDJ does the MIXING knob itself, in hardware, between this cue signal and
    // its own master. MASTER CUE adds the master to the cue side, as on a Pioneer.
    engine.setValue("[Master]", "headMix", DDJ1000Custom.masterCue ? 0 : -1);
    midi.sendShortMsg(0x96, 0x63, DDJ1000Custom.masterCue ? 0x7F : 0x00);
};

DDJ1000Custom.headMixMsb = function(channel, control, value) {
    DDJ1000Custom.headMixMsbValue = value;
};

DDJ1000Custom.headMixLsb = function(channel, control, value) {
    if (DDJ1000Custom.headMixMsbValue === undefined) {
        return;
    }
    DDJ1000Custom.headMixKnob = ((DDJ1000Custom.headMixMsbValue << 7) | value) / 16383 * 2 - 1;
    DDJ1000Custom.headApply();
};

DDJ1000Custom.masterCueButton = function(channel, control, value) {
    if (!value) {
        return;
    }
    DDJ1000Custom.masterCue = !DDJ1000Custom.masterCue;
    console.warn("Pioneered MASTER CUE: " + (DDJ1000Custom.masterCue ? "on" : "off"));
    DDJ1000Custom.headApply();
};

engine.beginTimer(4500, DDJ1000Custom.headApply, true);




// -- MASTER LEVEL (Pioneered) -------------------------------------------------
// The DDJ sets its own output level in hardware, after its headphone section
// takes the master. Mixxx no longer turns its master down as well, which made
// the master in the headphones depend on MASTER LEVEL. Mixxx's master is 0 dB.
DDJ1000Custom.masterLevelIgnore = function() {};
engine.beginTimer(4500, function() {
    engine.setValue("[Master]", "gain", 0.708); // -3 dB of headroom
}, true);

// -- Headphones handed to the DDJ (Pioneered) --------------------------------
// The DDJ mixes the headphones itself, in hardware: the MIXING knob, MASTER CUE
// and its light. Mixxx sends only the cued channels and does nothing else.
DDJ1000Custom.headApply = function() {
    engine.setValue("[Master]", "headMix", -1);
};
DDJ1000Custom.masterCueButton = function() {};

// -- SYNC in the CDJ modes (Pioneered) ---------------------------------------
// STANDARD: SYNC as always. CDJ-1000: no sync -- holding SYNC shows that deck's
// BPM, letting go hides it again.
DDJ1000Custom.syncButton = function(channel, control, value, status, group) {
    if (engine.getValue("[Pioneered]", "cdj_mode") === 1) {
        engine.setValue("[Pioneered]", "bpm_show" + group.charAt(8), value > 0 ? 1 : 0);
        DDJ1000Custom.sendBpmHidden(false);
        return;
    }
    PioneerDDJ1000.syncPress(channel, control, value, status, group);
};

// -- Jog-screen BPM in CDJ-1000 mode (Pioneered) -----------------------------
// Tell the bridge which decks have their BPM hidden (CC 0x70-0x73 on channel
// 16): hidden in CDJ-1000 mode unless SYNC is held. Sent on every change and
// repeated every 5 s, so a restarted bridge picks it up again.
DDJ1000Custom.bpmHiddenSent = [];
DDJ1000Custom.bpmHiddenTick = 0;
DDJ1000Custom.sendBpmHidden = function(force) {
    var cdj1000 = engine.getValue("[Pioneered]", "cdj_mode") === 1;
    for (var d = 1; d <= 4; d++) {
        var hidden = cdj1000 && engine.getValue("[Pioneered]", "bpm_show" + d) === 0 ? 1 : 0;
        if (force || DDJ1000Custom.bpmHiddenSent[d] !== hidden) {
            DDJ1000Custom.bpmHiddenSent[d] = hidden;
            midi.sendShortMsg(0xBF, 0x6F + d, hidden);
        }
    }
};
engine.beginTimer(500, function() {
    DDJ1000Custom.bpmHiddenTick = (DDJ1000Custom.bpmHiddenTick + 1) % 10;
    DDJ1000Custom.sendBpmHidden(DDJ1000Custom.bpmHiddenTick === 0);
});

// -- Jog nudge: an exact distance per turn (Pioneered) -----------------------
// While playing, the outer ring moves the track by its exact share of a beat:
// one full turn = jog_bend beats (1 = one beat, the middle jog feel), however
// fast it is turned. Mixxx moves a playing track by jog x 0.1 x the audio block
// length (its smoothing spreads that over a few blocks, keeping the total), so
// each tick's distance is turned into exactly that. Paused: the ring as before.
DDJ1000Custom.jogTicksPerTurn = 9328; // measured: one full turn of the outer ring
DDJ1000Custom.jogNudgeTrim = 0.25;     // calibration: higher = further per turn

DDJ1000Custom.jogOriginal = function(channel, control, value, status, group) {
    return PioneerDDJ1000.jogBend(channel, control, value, status, group);
};

DDJ1000Custom.jogNudge = function(channel, control, value, status, group) {
    if (!engine.getValue(group, "play")) {
        return DDJ1000Custom.jogOriginal(channel, control, value, status, group);
    }
    var ticks = value - 64;
    var bpm = engine.getValue(group, "file_bpm") || engine.getValue(group, "bpm");
    var blockMs = engine.getValue("[Master]", "latency");
    if (!ticks || !bpm || !blockMs) {
        return;
    }
    // Per side, set with the jogfeel command: decks 1/3 left, 2/4 right.
    var side = parseInt(group.charAt(8), 10) % 2 ? "jog_scale_l" : "jog_scale_r";
    var beatsPerTurn = Math.max(0.5, Math.min(2, engine.getValue("[Pioneered]", side) || 1));
    var trackSeconds = ticks / DDJ1000Custom.jogTicksPerTurn * beatsPerTurn * 60 / bpm
            * DDJ1000Custom.jogNudgeTrim;
    var jog = trackSeconds / (0.1 * blockMs / 1000);
    engine.setValue(group, "jog", engine.getValue(group, "jog") + jog);
};

// -- Browse knob zooms the waveform outside BROWSE (Pioneered) ---------------
// In the BROWSE view the knob scrolls the library as always; in any other view
// it zooms the waveform, the same as SHIFT + knob.
DDJ1000Custom.browseTurn = function(channel, control, value, status, group) {
    if (engine.getValue("[Tab]", "library") > 0) {
        return DDJ1000Custom.deb_B6_40(channel, control, value, status, group);
        return;
    }
    DDJ1000Custom.zoom(channel, control, value, status, group);
};


// ===== CDJ-2000NXS screens: which deck each side shows (Pioneered) ==========
// The DDJ does not report DECK 1/3 or 2/4 presses, but every control sends on
// its own deck's channel, so a message from a deck makes that deck the one its
// side's screen shows. The mapping's deck handlers are wrapped once loaded.
DDJ1000Custom.sideHandlers = ["DDJ1000Custom.beatJumpMode", "DDJ1000Custom.hotcueMode", "DDJ1000Custom.jogNudge", "DDJ1000Custom.pageLeft", "DDJ1000Custom.pageRight", "DDJ1000Custom.syncButton", "DDJ1000Custom.tempoLsb", "DDJ1000Custom.tempoMsb", "DDJ1000Custom.tempoRange", "PioneerDDJ1000.beatLoopButton", "PioneerDDJ1000.jogBend", "PioneerDDJ1000.jogGridSlide", "PioneerDDJ1000.jogGridStretch", "PioneerDDJ1000.jogScratch", "PioneerDDJ1000.jogSearch", "PioneerDDJ1000.jogTouch", "PioneerDDJ1000.latchPress", "PioneerDDJ1000.loopInAdjust", "PioneerDDJ1000.samplerBankDown", "PioneerDDJ1000.samplerBankUp", "PioneerDDJ1000.searchBackward", "PioneerDDJ1000.searchForward"];
DDJ1000Custom.sideSeen = function(status) {
    var type = status & 0xF0;
    var ch = status & 0x0F;
    if ((type !== 0x90 && type !== 0xB0) || ch > 3) {
        return;
    }
    var key = ch % 2 === 0 ? "side_l" : "side_r";
    if (engine.getValue("[Pioneered]", key) !== ch + 1) {
        engine.setValue("[Pioneered]", key, ch + 1);
    }
};
DDJ1000Custom.sideWrap = function() {
    var owners = {
        PioneerDDJ1000: typeof PioneerDDJ1000 !== "undefined" ? PioneerDDJ1000 : {},
        DDJ1000Custom: DDJ1000Custom
    };
    DDJ1000Custom.sideHandlers.forEach(function(path) {
        var dot = path.indexOf(".");
        var owner = owners[path.slice(0, dot)];
        var name = path.slice(dot + 1);
        var fn = owner ? owner[name] : undefined;
        if (typeof fn !== "function" || fn.pioneeredSide) {
            return;
        }
        var wrapped = function(channel, control, value, status) {
            DDJ1000Custom.sideSeen(status);
            return fn.apply(this, arguments);
        };
        wrapped.pioneeredSide = true;
        owner[name] = wrapped;
    });
};
// (Each side now follows the DDJ's own deck-active note: DDJ1000Custom.deckActive.)


// The DDJ says which deck is active on each side: note 0x3C on that deck's
// channel, velocity 127, sent on every DECK SELECT press.
DDJ1000Custom.deckActive = function(channel, control, value, status) {
    var ch = status & 0x0F;
    if (value > 0 && ch <= 3) {
        engine.setValue("[Pioneered]", ch % 2 === 0 ? "side_l" : "side_r", ch + 1);
    }
};


// Tempo range for the CDJ-2000 screens: [Pioneered],rangeN = deck N's range in %.
DDJ1000Custom.rangeShow = function() {
    for (var d = 1; d <= 4; d++) {
        engine.setValue("[Pioneered]", "range" + d,
            Math.round(engine.getValue("[Channel" + d + "]", "rateRange") * 100));
    }
};
engine.beginTimer(1500, function() {
    for (var d = 1; d <= 4; d++) {
        engine.makeConnection("[Channel" + d + "]", "rateRange", DDJ1000Custom.rangeShow);
    }
    DDJ1000Custom.rangeShow();
}, true);


// ===== CDJ-2000 screens: NXS2-style time, phase meter, bars to the next cue ====
// Runs 25 times a second while CDJ-2000 mode is on, for the two decks on screen.
DDJ1000Custom.nxsRemainWhen = 1; // [Pioneered],timemode value meaning REMAIN
DDJ1000Custom.nxsSet = function(key, value) {
    if (engine.getValue("[Pioneered]", key) !== value) {
        engine.setValue("[Pioneered]", key, value);
    }
};
DDJ1000Custom.nxsDeckInfo = function(deck) {
    var g = "[Channel" + deck + "]";
    var dur = engine.getValue(g, "duration");
    var frac = engine.getValue(g, "playposition");
    var info = {loaded: dur > 0, dur: dur, frac: frac, inBar: 0, bars: -1};
    var bpm = engine.getValue(g, "file_bpm");
    if (!info.loaded || bpm <= 0) {
        return info;
    }
    // Position in the bar, counted from the start of the track's beat grid.
    var bd = engine.getValue(g, "beat_distance");
    var beat = Math.round(frac * dur * bpm / 60 - bd);
    info.inBar = ((((beat % 4) + 4) % 4) + bd) / 4;
    // Bars to the next cue (cue point or hot cue) ahead of the playhead.
    var rate = engine.getValue(g, "track_samplerate");
    var total = engine.getValue(g, "track_samples");
    if (rate > 0 && total > 0) {
        var here = frac * total;
        var next = -1;
        var cues = [engine.getValue(g, "cue_point")];
        for (var h = 1; h <= 8; h++) {
            cues.push(engine.getValue(g, "hotcue_" + h + "_position"));
        }
        cues.forEach(function(p) {
            if (p > here + 1 && (next < 0 || p < next)) {
                next = p;
            }
        });
        if (next > 0) {
            info.bars = (next - here) / (rate * 2) * bpm / 60 / 4;
        }
    }
    return info;
};
DDJ1000Custom.nxsTick = function() {
    if (engine.getValue("[Pioneered]", "nxs") < 1) {
        return;
    }
    var master = 0;
    for (var d = 1; d <= 4; d++) {
        if (engine.getValue("[Channel" + d + "]", "sync_leader") > 0) {
            master = d;
            break;
        }
    }
    var remain = engine.getValue("[Pioneered]", "timemode") === DDJ1000Custom.nxsRemainWhen;
    var shown = {
        l: engine.getValue("[Pioneered]", "side_l") || 1,
        r: engine.getValue("[Pioneered]", "side_r") || 2
    };
    ["l", "r"].forEach(function(side) {
        var deck = shown[side];
        var me = DDJ1000Custom.nxsDeckInfo(deck);
        // Time as mm:ss.mmm, remaining or elapsed like the skin's REMAIN / TIME.
        var t = me.loaded ? Math.max(0, remain ? me.dur - me.frac * me.dur : me.frac * me.dur) : 0;
        var ms = Math.floor(t * 1000);
        var digits = [Math.floor(ms / 600000) % 10, Math.floor(ms / 60000) % 10,
            Math.floor(ms / 10000) % 6, Math.floor(ms / 1000) % 10,
            Math.floor(ms / 100) % 10, Math.floor(ms / 10) % 10, ms % 10];
        for (var i = 0; i < 7; i++) {
            DDJ1000Custom.nxsSet("t_" + side + "_" + i, digits[i]);
        }
        // Phase meter: orange = the sync master, or the deck on the other screen
        // when this deck is the master (or nothing is); blue = this deck.
        var ref = (master > 0 && master !== deck) ? master : shown[side === "l" ? "r" : "l"];
        var other = DDJ1000Custom.nxsDeckInfo(ref);
        DDJ1000Custom.nxsSet("pown_" + side, me.inBar);
        DDJ1000Custom.nxsSet("pref_" + side, other.inBar);
        DDJ1000Custom.nxsSet("refvis_" + side, other.loaded ? 1 : 0);
        DDJ1000Custom.nxsSet("refdeck_" + side, ref);
        DDJ1000Custom.nxsSet("refbpm_" + side,
            Math.round(engine.getValue("[Channel" + ref + "]", "bpm") * 10) / 10);
        DDJ1000Custom.nxsSet("bars_" + side, me.bars >= 0 ? Math.floor(me.bars * 10) / 10 : 0);
        DDJ1000Custom.nxsSet("barsvis_" + side, me.bars >= 0 ? 1 : 0);
        DDJ1000Custom.nxsSet("refbars_" + side, other.bars >= 0 ? Math.floor(other.bars * 10) / 10 : 0);
        DDJ1000Custom.nxsSet("refbarsvis_" + side, other.loaded && other.bars >= 0 ? 1 : 0);
    });
};
engine.beginTimer(40, DDJ1000Custom.nxsTick);
