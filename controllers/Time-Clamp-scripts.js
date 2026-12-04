// Keeps the track time two-state.
//
// WNumberPos::mousePressEvent cycles elapsed -> remaining -> both -> elapsed
// and there is no skin attribute to shorten that. The control it writes is
// [Controls],ShowDurationRemaining ([Controls],PositionDisplay is only the
// config-file key, not a control). Watching that control and pushing "both"
// straight back to "elapsed" leaves two reachable modes.
//
// Clamping to elapsed rather than remaining matters: clamping to remaining
// would land back on the mode the next click leaves, so the time would stick.

var TimeClamp = {};

TimeClamp.ELAPSED = 0;
TimeClamp.BOTH = 2;

TimeClamp.clamp = function (value) {
    if (value === TimeClamp.BOTH) {
        engine.setValue("[Controls]", "ShowDurationRemaining", TimeClamp.ELAPSED);
    }
};

TimeClamp.initWhenSkinReady = function () {
    TimeClamp.connection = engine.makeConnection(
        "[Controls]", "ShowDurationRemaining", TimeClamp.clamp);
    TimeClamp.clamp(engine.getValue("[Controls]", "ShowDurationRemaining"));
    ["mode2", "mode24", "mode4"].forEach(TimeClamp.watchMode);
    TimeClamp.zoomConnection = engine.makeConnection(
        "[Pioneered]", "zoomcycle", TimeClamp.zoomCycle);
    TimeClamp.autoDjConnection = engine.makeConnection(
        "[AutoDJ]", "enabled", TimeClamp.autoDjSync);
    TimeClamp.fxLenConnection = engine.makeConnection(
        "[EffectRack1_EffectUnit1_Effect1]", "meta", TimeClamp.fxLen);
    if (TimeClamp.fxLenConnection) {
        TimeClamp.modeConnections.push(TimeClamp.fxLenConnection);
        TimeClamp.fxLen(engine.getValue("[EffectRack1_EffectUnit1_Effect1]", "meta"));
    }
    if (TimeClamp.autoDjConnection) {
        TimeClamp.modeConnections.push(TimeClamp.autoDjConnection);
    }
    if (TimeClamp.zoomConnection) {
        TimeClamp.modeConnections.push(TimeClamp.zoomConnection);
    }
    TimeClamp.oskConnection = engine.makeConnection(
        "[Pioneered]", "osk", TimeClamp.oskPress);
    if (TimeClamp.oskConnection) {
        TimeClamp.modeConnections.push(TimeClamp.oskConnection);
    }
    TimeClamp.oskReqConnection = engine.makeConnection(
        "[Pioneered]", "osk_req", TimeClamp.oskReq);
    if (TimeClamp.oskReqConnection) {
        TimeClamp.modeConnections.push(TimeClamp.oskReqConnection);
    }
    engine.beginTimer(1000, TimeClamp.oskBeat);
    TimeClamp.prefsConnection = engine.makeConnection(
        "[Pioneered]", "prefs_btn", TimeClamp.prefsPress);
    if (TimeClamp.prefsConnection) {
        TimeClamp.modeConnections.push(TimeClamp.prefsConnection);
    }
    TimeClamp.applyMode("mode2"); // Pioneered: start in 2 DECK
};

// The Mixxx version badge acts as a Preferences button: the press is
// broadcast as 0xB0 0x25 and the djbox-osk-midi daemon types Ctrl+P into
// the app (there is no ControlObject for the preferences dialog).
// Pioneered: a tap (let go within three seconds) toggles Preferences as
// before; holding for three seconds opens the power menu instead, at the
// three-second mark, broadcast as 0xB0 0x26.
TimeClamp.prefsHoldMs = 20;
TimeClamp.prefsTimer = 0;
TimeClamp.prefsHeld = false;

TimeClamp.prefsPress = function (value) {
    if (value === 1) {
        TimeClamp.prefsHeld = false;
        if (TimeClamp.prefsTimer) {
            engine.stopTimer(TimeClamp.prefsTimer);
        }
        TimeClamp.prefsTimer = engine.beginTimer(TimeClamp.prefsHoldMs, function () {
            TimeClamp.prefsTimer = 0;
            TimeClamp.prefsHeld = true;
            midi.sendShortMsg(0xB0, 0x26, 0x7F);
            midi.sendShortMsg(0xB0, 0x26, 0x00);
        }, true);
        return;
    }
    if (TimeClamp.prefsTimer) {
        engine.stopTimer(TimeClamp.prefsTimer);
        TimeClamp.prefsTimer = 0;
    }
    if (!TimeClamp.prefsHeld) {
        midi.sendShortMsg(0xB0, 0x25, 0x7F);
        midi.sendShortMsg(0xB0, 0x25, 0x00);
    }
    TimeClamp.prefsHeld = false;
};

// On-screen keyboard. The KBD button is a plain push on [Pioneered],osk:
// each press flips the desired state. The patched WSearchLineEdit sets
// [Pioneered],osk_req while the search box has focus (Android-style
// auto-show). A once-a-second heartbeat broadcasts the desired state as
// 0xB0 0x20 0x7F/0x00; the djbox-osk-midi daemon shows or hides the
// overlay when the level changes. Level + heartbeat instead of edges makes
// the chain self-healing against dropped or late MIDI events.
TimeClamp.oskState = 0;

TimeClamp.oskPress = function (value) {
    if (value !== 1) {
        return;
    }
    TimeClamp.oskState = TimeClamp.oskState ? 0 : 1;
    TimeClamp.oskBurst();
};

TimeClamp.oskReq = function (value) {
    TimeClamp.oskState = value ? 1 : 0;
    TimeClamp.oskBurst();
};

TimeClamp.oskBeat = function () {
    midi.sendShortMsg(0xB0, 0x20, TimeClamp.oskState ? 0x7F : 0x00);
};

// The MIDI output path holds back an event until the next one is queued, so
// on a state CHANGE send the level twice: the second message flushes the
// first out immediately instead of waiting for the next heartbeat.
TimeClamp.oskBurst = function () {
    TimeClamp.oskBeat();
    TimeClamp.oskBeat();
};

TimeClamp.cpuIn = function (channel, control, value) {
    engine.setValue("[Pioneered]", "cpu", value);
};

TimeClamp.tempIn = function (channel, control, value) {
    engine.setValue("[Pioneered]", "temp", value);
};

// View radio. Waveform rows and deck cards are independent:
//   2 DECK   one deck pair, matching cards
//   2/4 DECK one deck pair, all four cards
//   4 DECK   everything
// Pressing the active 2 or 2/4 button again flips between decks 1-2 and 3-4.
TimeClamp.currentMode = "mode4";
TimeClamp.pairB = false; // false: decks 1-2, true: decks 3-4

TimeClamp.applyMode = function (mode) {
    var rows;
    // Pioneered CDJ modes (switched by the top-bar mode button, remembered).
    var cdj1000 = engine.getValue("[Pioneered]", "cdj_mode") === 1;
    var nxs = engine.getValue("[Pioneered]", "cdj_mode") === 2;
    if (!TimeClamp.cdjConnection) {
        TimeClamp.cdjConnection = engine.makeConnection("[Pioneered]", "cdj_mode", function () {
            TimeClamp.applyMode(TimeClamp.currentMode);
        });
    }
    if (mode === "mode4") {
        rows = [1, 1, 1, 1];
    } else if (TimeClamp.pairB) {
        rows = [0, 0, 1, 1];
    } else {
        rows = [1, 1, 0, 0];
    }
    if (cdj1000) {
        rows = [0, 0, 0, 0]; // CDJ-1000: no scrolling waveforms
    }
    if (nxs) {
        rows = [0, 0, 0, 0]; // CDJ-2000NXS: its own screens instead
    }
    // cards: [smalltop, smallbot, bigtop, bigbot]
    var cards;
    if (mode === "mode2") {
        cards = TimeClamp.pairB ? [0, 0, 0, 1] : [0, 0, 1, 0];
    } else {
        cards = [1, 1, 0, 0];
    }
    if (nxs) {
        cards = [0, 0, 0, 0];
    }
    engine.setValue("[Pioneered]", "nxs", nxs ? 1 : 0);
    // disp* drive the button lights; mode* are momentary triggers.
    ["mode2", "mode24", "mode4"].forEach(function (m) {
        engine.setValue("[Pioneered]", "disp" + m.slice(4), m === mode ? 1 : 0);
    });
    // Hide first, show after: the other order flashes all four rows during
    // a pair flip.
    rows.forEach(function (visible, i) {
        if (!visible) {
            engine.setValue("[Pioneered]", "show_wf" + (i + 1), 0);
        }
    });
    rows.forEach(function (visible, i) {
        if (visible) {
            engine.setValue("[Pioneered]", "show_wf" + (i + 1), 1);
        }
    });
    // Same hide-first rule for the card rows.
    var cardKeys = ["card_smalltop", "card_smallbot", "card_bigtop", "card_bigbot"];
    cardKeys.forEach(function (k, i) {
        if (!cards[i]) {
            engine.setValue("[Pioneered]", k, 0);
        }
    });
    cardKeys.forEach(function (k, i) {
        if (cards[i]) {
            engine.setValue("[Pioneered]", k, 1);
        }
    });
    // CDJ-1000: blue overview, and no BPM (SYNC held shows it, see ddj1000-custom.js).
    engine.setValue("[Pioneered]", "ov_rgb", cdj1000 ? 0 : 1);
    engine.setValue("[Pioneered]", "ov_blue", cdj1000 ? 1 : 0);
    for (var d = 1; d <= 4; d++) {
        engine.setValue("[Pioneered]", "bpm_show" + d, cdj1000 ? 0 : 1);
    }
};

// ZOOM cycles inwards and wraps, the Pioneer way: each press zooms in one
// step on every deck; past the tightest step it jumps back out to the widest.
TimeClamp.ZOOM_WIDEST = 8;

// Pioneered: the ladder runs up to the furthest zoom set on the Pioneered
// preferences page, in steps that stay useful as it gets wide.
TimeClamp.zoomLadder = function () {
    var widest = engine.getValue("[Pioneered]", "zoom_widest");
    if (!(widest >= 1)) {
        widest = TimeClamp.ZOOM_WIDEST;
    }
    var steps = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 40];
    var ladder = [];
    for (var i = 0; i < steps.length; i++) {
        if (steps[i] < widest) {
            ladder.push(steps[i]);
        }
    }
    ladder.push(widest);
    return ladder;
};

TimeClamp.zoomCycle = function (value) {
    if (!value) {
        return;
    }
    var ladder = TimeClamp.zoomLadder();
    var zoom = engine.getValue("[Channel1]", "waveform_zoom");
    var next = ladder[ladder.length - 1];
    for (var i = ladder.length - 1; i >= 0; i--) {
        if (ladder[i] < zoom - 0.01) {
            next = ladder[i];
            break;
        }
    }
    for (var deck = 1; deck <= 4; deck++) {
        engine.setValue("[Channel" + deck + "]", "waveform_zoom", next);
    }
};

TimeClamp.modeConnections = [];

TimeClamp.watchMode = function (mode) {
    var connection = engine.makeConnection("[Pioneered]", mode, function (value) {
        if (value !== 1) {
            return;
        }
        if (TimeClamp.profile2 && mode !== "mode2") {
            // 2-deck controller profile: only the 2 DECK view exists.
            return;
        }
        if (mode === TimeClamp.currentMode && mode !== "mode4"
                && !TimeClamp.profile2) {
            // Second press on the active button: flip the deck pair.
            TimeClamp.pairB = !TimeClamp.pairB;
        } else {
            TimeClamp.currentMode = mode;
            TimeClamp.pairB = false;
        }
        TimeClamp.applyMode(mode);
    });
    if (connection) {
        TimeClamp.modeConnections.push(connection);
    }
};

// Deck profile, driven by the djbox-cpu-midi daemon (0xB0 0x23 level):
// 0x7F while a known 2-channel controller (DDJ-FLX4, DDJ-400, ...) is
// plugged in, 0x00 for 4-deck controllers or none. In the 2-deck profile
// the UI collapses to the 2 DECK view: the 2/4 and 4 DECK buttons hide
// (skin binds their visibility to [Pioneered],profile2), the browse pane
// drops the deck 3/4 card row, and pair flipping is disabled.
TimeClamp.profile2 = 0;

TimeClamp.profileIn = function (channel, control, value) {
    var want = value >= 64 ? 1 : 0;
    if (want === TimeClamp.profile2) {
        return;    // heartbeat, no change
    }
    TimeClamp.profile2 = want;
    engine.setValue("[Pioneered]", "profile2", want);
    engine.setValue("[Pioneered]", "show_cardbot", want ? 0 : 1);
    TimeClamp.currentMode = want ? "mode2" : "mode4";
    TimeClamp.pairB = false;
    TimeClamp.applyMode(TimeClamp.currentMode);
};

// CONTINUE mode with beatmatching: while AutoDJ runs, decks 1-2 get sync
// lock and quantize, so transitions land on the beat.
TimeClamp.autoDjSync = function (value) {
    for (var d = 1; d <= 2; d++) {
        engine.setValue("[Channel" + d + "]", "sync_enabled", value ? 1 : 0);
        engine.setValue("[Channel" + d + "]", "quantize", value ? 1 : 0);
    }
};

// LENGTH as a percentage: mirror the Beat FX meta knob (0..1) into a
// display control scaled to 0..100 for the skin.
TimeClamp.fxLen = function (value) {
    engine.setValue("[Pioneered]", "fxlen", Math.round(value * 100));
};

TimeClamp.shutdown = function () {
    if (TimeClamp.connection) {
        TimeClamp.connection.disconnect();
    }
    TimeClamp.modeConnections.forEach(function (c) { c.disconnect(); });
};

// Pioneered: Mixxx can start this mapping before the skin has finished
// loading, and the skin is what creates the [Pioneered] controls it connects
// to. Started too early, every connection fails and the mode buttons, the
// keyboard button and the badge stay dead until Mixxx is restarted. So wait
// until one of the skin's controls exists and the screen is being redrawn
// again (the skin loads in one go, with the screen frozen), then start.
TimeClamp.init = function (id, debugging) {
    var waited = 0;    // half-seconds waited so far
    var seen = -1;     // when the skin's controls first existed
    var lastTick = -1;
    var start = function () {
        TimeClamp.initWhenSkinReady.call(TimeClamp, id, debugging);
    };
    var attempt = function () {
        waited++;
        if (seen < 0) {
            var probe = engine.makeConnection("[Pioneered]", "prefs_btn", function () {});
            if (probe) {
                probe.disconnect();
                seen = waited;
            }
        }
        if (seen >= 0) {
            var tick = engine.getValue("[App]", "gui_tick_50ms_period_s");
            if ((lastTick >= 0 && tick > lastTick) || waited - seen >= 60) {
                start();
                return;
            }
            lastTick = tick;
        } else if (waited >= 240) {
            start();
            return;
        }
        engine.beginTimer(500, attempt, true);
    };
    attempt();
};

// -- Jog feel per side, set from SSH with the jogfeel command (Pioneered) ----
// CC 0x30 = left (decks 1/3), 0x31 = right (decks 2/4); 0-127 maps to a scale
// of 0.5 to 2 on a log curve, 64 being 1 (one beat per full turn).
TimeClamp.jogScale = function (channel, control, value) {
    engine.setValue("[Pioneered]", control === 0x30 ? "jog_scale_l" : "jog_scale_r",
            Math.pow(2, value / 127 * 2 - 1));
};
