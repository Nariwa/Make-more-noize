(() => {
    "use strict";

    const panel = document.querySelector(".sequencer_panel");
    if (!panel) return;

    const synth = window.synthesizer;
    const rhythm = panel.querySelector('[name="rhythm"]');
    const steps = panel.querySelectorAll(".pattern_step");
    const barLength = steps.length;
    const playButton = panel.querySelector(".pattern_play");
    const rhythms = [
        [1, 3, 5, 7, 9, 11, 13, 15],
        [1, 2, 5, 6, 9, 10, 13, 14],
        [1, 2, 4, 6, 7, 9, 11, 12, 14],
        [1, 3, 5, 6, 8, 9, 11, 13, 14, 16]
    ];
    const note = 72;
    let notes;
    let playing = false;
    let frameId;
    let currentStep;

    function showStep(index) {
        if (index === currentStep) return;
        currentStep = index;
        const start = index < 0 ? 0 : index - index % barLength;
        steps.forEach((step, i) => {
            step.setAttribute("aria-pressed", String(notes[start + i] !== null));
            if (index === start + i) step.setAttribute("aria-current", "step");
            else step.removeAttribute("aria-current");
        });
    }

    function selectRhythm() {
        let bars = rhythms;
        if (rhythm.value !== "5") {
            bars = [rhythms[Number(rhythm.value) - 1]];
        }

        // При нечётном числе нот чередование замыкается за два прохода.
        const count = bars.flat().length;
        if (count % 2 === 1) bars = bars.concat(bars);

        notes = Array(bars.length * barLength).fill(null);
        let played = 0;
        bars.forEach((bar, barIndex) => {
            const start = barIndex * barLength;
            for (const step of bar) {
                played++;
                notes[start + step - 1] = played % 2 === 0 ? note + 2 : note;
            }
        });

        currentStep = undefined;
        showStep(-1);
        if (playing) synth.setPattern(notes);
    }

    function followSound() {
        showStep(synth.getPatternStep());
        frameId = requestAnimationFrame(followSound);
    }

    function stop() {
        playing = false;
        synth.setPattern(null);
        cancelAnimationFrame(frameId);
        showStep(-1);
        playButton.textContent = "Play pattern";
    }

    playButton.addEventListener("click", async () => {
        if (playing) {
            stop();
            return;
        }
        playing = true;
        synth.setPattern(notes);
        playButton.textContent = "Stop pattern";
        followSound();
        try {
            await synth.start();
        } catch (error) {
            stop();
            console.error("Could not play pattern:", error);
        }
    });

    rhythm.addEventListener("change", selectRhythm);
    selectRhythm();
})();
