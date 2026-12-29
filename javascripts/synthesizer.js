(() => {
    "use strict";

    if (window.synthesizer) return;

    const beat = 60 / 108;

    const parts = [
        {
            name: "left",
            selector: ".noise_01",
            notes: [
                69, 72, 76, 72, 69, 64, 67, 64,
                69, 72, 77, 72, 69, 65, 64, 65,
                67, 72, 76, 79, 76, 72, 67, 64,
                67, 71, 74, 71, 69, 67, 62, 67
            ],
            gate: beat,
            volume: 0.16
        },
        {
            name: "center",
            selector: ".noise_03",
            notes: [
                60, 63, 67, 72,
                67, 63, 58, 63,
                60, 65, 68, 72,
                68, 65, 63, 58
            ],
            gate: beat * 0.8,
            volume: 0.14
        },
        {
            name: "right",
            selector: ".noise_02",
            notes: [
                45, 45, 52, 45, 41, 41, 48, 41,
                48, 48, 43, 48, 43, 43, 50, 43
            ],
            gate: beat * 0.9,
            volume: 0.22
        }
    ];

    const channels = [];
    const clamp = (value) => Math.max(0, Math.min(1, value));

    let context, master, patternVolume, impulse, ready;
    let volume = window.liveMixer?.masterLevel ?? 0.55;
    const patternTrack = { playing: null };
    let patternRevision = 0;
    let patternStart = null;
    let patternLength = 0;
    const pendingChannels = new Set();
    let renderRevision = 0;
    let renderTimer;

    function change(param, value) {
        param.setTargetAtTime(value, context.currentTime, 0.02);
    }

    function makeEffect(input, effectInput, effectOutput = effectInput) {
        const dry = context.createGain();
        const wet = context.createGain();
        const output = context.createGain();

        wet.gain.value = 0;

        input.connect(dry).connect(output);
        input.connect(effectInput);
        effectOutput.connect(wet).connect(output);

        return { dry, wet, output };
    }

    function setEffect(effect, amount) {
        const wet = clamp(amount);

        change(effect.dry.gain, 1 - wet);
        change(effect.wet.gain, wet);
    }

    function makeChorus(input) {
        const send = context.createGain();
        const output = context.createGain();

        output.gain.value = 0.7;

        [-0.8, 0.8].forEach((pan, i) => {
            const delay = context.createDelay(0.1);
            const panner = context.createStereoPanner();
            const wobble = context.createOscillator();
            const width = context.createGain();

            delay.delayTime.value = 0.015 + i * 0.008;
            panner.pan.value = pan;
            wobble.frequency.value = 0.8 + i * 0.3;
            width.gain.value = 0.006;

            send.connect(delay).connect(panner).connect(output);
            wobble.connect(width).connect(delay.delayTime);

            wobble.start();
        });

        return makeEffect(input, send, output);
    }

    function makeDelay(input) {
        const left = context.createDelay(1);
        const right = context.createDelay(1);
        const leftPan = context.createStereoPanner();
        const rightPan = context.createStereoPanner();
        const feedback = context.createGain();
        const output = context.createGain();

        left.delayTime.value = right.delayTime.value = beat * 0.75;

        leftPan.pan.value = -1;
        rightPan.pan.value = 1;
        feedback.gain.value = 0.55;

        left.connect(leftPan).connect(output);
        left.connect(right).connect(rightPan).connect(output);
        right.connect(feedback).connect(left);

        return makeEffect(input, left, output);
    }

    function makeImpulse() {
        const buffer = context.createBuffer(
            2,
            Math.round(context.sampleRate * 3.5),
            context.sampleRate
        );

        for (let channel = 0; channel < 2; channel++) {
            const samples = buffer.getChannelData(channel);

            for (let i = 0; i < samples.length; i++) {
                samples[i] =
                    (Math.random() * 2 - 1) *
                    (1 - i / samples.length) ** 2;
            }
        }

        return buffer;
    }

    function makeChannel(panel, part) {
        const input = context.createGain();

        const chorus = makeChorus(input);
        const delay = makeDelay(chorus.output);

        const room = context.createConvolver();
        room.buffer = impulse;

        const reverb = makeEffect(delay.output, room);
        if (window.liveMixer) {
            window.liveMixer.connectChannel(part.name, reverb.output, master);
        } else {
            reverb.output.connect(master);
        }

        const channel = { panel, part, input };
        const effects = [chorus, delay, reverb];
        panel.querySelectorAll(".effect input").forEach((control, i) => {
            const effect = effects[i];
            if (!effect) return;
            const update = () => setEffect(effect, control.valueAsNumber);
            control.addEventListener("input", update);
            update();
        });

        panel.addEventListener("input", (event) => {
            if (event.target.matches(".slider input")) updateSound(channel);
        });
        panel.addEventListener("click", (event) => {
            if (event.target.closest("[data-wave]")) updateSound(channel);
        });

        window.soundChannels?.registerGain(part.name, input);

        return channel;
    }

    function readEnvelope(panel) {
        // У центрального канала нет ручек Attack и Decay.
        const attack = panel.querySelector('[name="attack"]')?.valueAsNumber ?? 0.5;
        const decay = panel.querySelector('[name="decay"]')?.valueAsNumber ?? 0.5;
        const sustain = panel.querySelector('[name="sustain"]').valueAsNumber;
        const release = panel.querySelector('[name="release"]').valueAsNumber;

        return [
            Math.max(0.005, attack),
            Math.max(0.005, decay),
            clamp(sustain / 100),
            Math.max(0.005, release)
        ];
    }

    function envelope(param, time, gate, settings, peak) {
        const [attack, decay, sustain, release] = settings;

        let level = Math.min(1, gate / attack);

        param.setValueAtTime(0, time);

        param.linearRampToValueAtTime(level * peak, time + Math.min(attack, gate));

        if (gate > attack) {
            const end = Math.min(attack + decay, gate);

            level = 1 - (1 - sustain) * (end - attack) / decay;

            param.linearRampToValueAtTime(level * peak, time + end);

            if (gate > attack + decay) {
                param.setValueAtTime(level * peak, time + gate);
            }
        }

        param.linearRampToValueAtTime(0, time + gate + release);
    }

    function buildChannelLoop(channel) {
        const wave = channel.panel.querySelector("[data-wave].active")?.dataset.wave || "sine";
        return buildLoop(channel.part, wave, readEnvelope(channel.panel), 16);
    }

    async function buildLoop(part, wave, settings, beats) {
        const { notes, gate, volume } = part;
        const frames = Math.round(beat * beats * context.sampleRate);
        const duration = frames / context.sampleRate;
        const type = wave === "pulse" ? "square" : wave;

        // Во втором проходе уже слышны затухающие ноты с конца первого.
        const offline = new OfflineAudioContext(1, frames * 2, context.sampleRate);

        for (let cycle = 0; cycle < 2; cycle++) {
            notes.forEach((note, i) => {
                if (note === null) return;
                const time = duration * (cycle + i / notes.length);

                const oscillator = offline.createOscillator();
                const gain = offline.createGain();

                oscillator.type = type;
                oscillator.frequency.value = 440 * 2 ** ((note - 69) / 12);

                gain.gain.value = 0;

                envelope(gain.gain, time, gate, settings, volume);

                oscillator.connect(gain).connect(offline.destination);

                oscillator.start(time);
                oscillator.stop(time + gate + settings[3]);
            });
        }

        const rendered = await offline.startRendering();

        const buffer = context.createBuffer(1, frames, context.sampleRate);
        buffer.getChannelData(0).set(rendered.getChannelData(0).subarray(frames));

        return buffer;
    }

    function playLoop(channel, buffer, when, offset = 0) {
        const source = context.createBufferSource();
        const fade = context.createGain();

        source.buffer = buffer;
        source.loop = true;
        fade.gain.value = 0;

        source.connect(fade).connect(channel.input);
        source.start(when, offset);
        fade.gain.setTargetAtTime(1, when, 0.01);

        stopLoop(channel, when);
        channel.playing = { source, fade };
    }

    function stopLoop(channel, when) {
        const previous = channel.playing;
        if (!previous) return;

        previous.fade.gain.setTargetAtTime(0, when, 0.01);
        previous.source.onended = () => {
            previous.source.disconnect();
            previous.fade.disconnect();
        };
        previous.source.stop(when + 0.08);
        channel.playing = null;
    }

    async function renderPending() {
        const batch = [...pendingChannels];
        if (!batch.length) return;
        const revision = renderRevision;
        const buffers = await Promise.all(batch.map(buildChannelLoop));
        // За время расчёта пользователь мог снова изменить настройки.
        if (revision !== renderRevision) return;

        const when = context.currentTime + 0.02;
        batch.forEach((channel, i) => {
            const buffer = buffers[i];
            playLoop(channel, buffer, when, when % buffer.duration);
        });
        pendingChannels.clear();
    }

    function updateSound(channel) {
        pendingChannels.add(channel);
        renderRevision++;
        clearTimeout(renderTimer);
        renderTimer = setTimeout(() => renderPending().catch(reportError), 40);
    }

    async function setPattern(notes) {
        const revision = ++patternRevision;
        patternStart = null;

        if (!notes) {
            if (context) stopLoop(patternTrack, context.currentTime);
            return;
        }

        try {
            await start();
            if (revision !== patternRevision) return;

            const step = beat / 4;
            const gate = step * 0.8;
            const part = { notes, gate, volume: 0.14 };
            const settings = [gate / 2, gate / 2, 0.5, step - gate];
            const buffer = await buildLoop(part, "triangle", settings, notes.length / 4);
            if (revision !== patternRevision) return;

            patternStart = context.currentTime + 0.02;
            patternLength = notes.length;
            playLoop(patternTrack, buffer, patternStart);
        } catch (error) {
            reportError(error);
        }
    }

    function getPatternStep() {
        if (patternStart === null || context.currentTime < patternStart) return -1;
        const duration = patternTrack.playing.source.buffer.duration;
        const phase = ((context.currentTime - patternStart) % duration) / duration;
        return Math.floor(phase * patternLength);
    }

    async function start() {
        if (!context) context = new AudioContext();

        const resumed = context.state === "running"
            ? Promise.resolve()
            : context.resume();

        if (!master) {
            master = context.createGain();
            master.gain.value = volume;

            const compressor = context.createDynamicsCompressor();

            compressor.threshold.value = -12;
            compressor.knee.value = 6;
            compressor.ratio.value = 12;
            compressor.attack.value = 0.003;
            compressor.release.value = 0.2;

            master.connect(compressor).connect(context.destination);

            patternTrack.input = context.createGain();
            const patternChorus = makeChorus(patternTrack.input);
            const patternDelay = makeDelay(patternChorus.output);
            setEffect(patternChorus, 0.25);
            setEffect(patternDelay, 0.25);

            patternVolume = context.createGain();
            patternVolume.gain.value = volume * 0.65;
            patternDelay.output.connect(patternVolume).connect(context.destination);

            impulse = makeImpulse();

            for (const part of parts) {
                const panel = document.querySelector(part.selector);
                if (panel) channels.push(makeChannel(panel, part));
            }
        }

        await resumed;

        if (context.state !== "running") return;

        if (!ready) {
            clearTimeout(renderTimer);
            renderRevision++;
            for (const channel of channels) pendingChannels.add(channel);
            ready = renderPending().catch((error) => {
                ready = null;
                throw error;
            });
        }

        return ready;
    }

    function setVolume(value) {
        volume = clamp(Number(value));

        if (master) {
            change(master.gain, volume);
            change(patternVolume.gain, volume * 0.65);
        }
    }

    function reportError(error) {
        if (error.name !== "NotAllowedError") {
            console.error("Could not start synthesizer:", error);
        }
    }

    window.synthesizer = {
        start,
        setVolume,
        setPattern,
        getPatternStep
    };

    function activate() {
        start().catch(reportError);
    }

    for (const event of ["click", "keydown", "pointerdown", "pointerup"]) {
        document.addEventListener(event, activate, true);
    }
    activate();
})();
