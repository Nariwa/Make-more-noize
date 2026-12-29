(() => {
    "use strict";

    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

    const channels = new Map();

    function markActive(button, active) {
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    }

    function setupSliders(panel) {
        panel.querySelectorAll(".slider input").forEach((input) => {
            const slider = input.closest(".slider");
            const output = slider.querySelector("output");

            function update() {
                const value = input.valueAsNumber;
                const min = Number(input.min);
                const progress = (value - min) / (Number(input.max) - min);

                // Закрашенная часть дорожки заканчивается в центре бегунка шириной 1vw.
                slider.style.setProperty("--fill", `calc(0.5vw + (100% - 1vw) * ${progress})`);

                if (input.dataset.unit === "%") {
                    output.textContent = value + " %";
                } else {
                    output.textContent = value.toFixed(2) + " s";
                }
            }

            input.addEventListener("input", update);
            update();
        });
    }

    function setupWaveButtons(panel) {
        const buttons = panel.querySelectorAll("[data-wave]");
        for (const button of buttons) {
            button.addEventListener("click", () => {
                for (const item of buttons) markActive(item, item === button);
            });
        }
    }

    function setupDials(panel) {
        panel.querySelectorAll(".effect input").forEach((input) => {
            const dial = input.closest(".dial");
            const output = input.closest(".effect").querySelector("output");

            let drag = null;

            function update() {
                const angle = input.valueAsNumber * 270;
                dial.style.setProperty("--arc", `${angle}deg`);
                dial.style.setProperty("--angle", `${angle - 135}deg`);

                output.textContent = input.valueAsNumber.toFixed(2);
                input.setAttribute("aria-valuetext", output.textContent);
            }

            input.addEventListener("pointerdown", (event) => {
                if (input.disabled || event.button !== 0) return;

                event.preventDefault();
                input.focus();
                input.setPointerCapture(event.pointerId);

                drag = {
                    id: event.pointerId,
                    x: event.clientX,
                    y: event.clientY,
                    value: input.valueAsNumber
                };
            });

            input.addEventListener("pointermove", (event) => {
                if (!drag || event.pointerId !== drag.id || input.disabled) return;

                // Движение вправо или вверх на 14 пикселей даёт один шаг.
                const distance = event.clientX - drag.x + drag.y - event.clientY;
                const steps = Math.round(distance / 14);
                const value = clamp(drag.value + steps * Number(input.step), 0, 1);
                if (input.valueAsNumber === value) return;

                input.valueAsNumber = value;
                input.dispatchEvent(new Event("input", { bubbles: true }));
            });

            function finishDrag() {
                drag = null;
            }

            input.addEventListener("pointerup", finishDrag);
            input.addEventListener("pointercancel", finishDrag);
            input.addEventListener("lostpointercapture", finishDrag);
            input.addEventListener("input", update);

            update();
        });
    }

    function updateChannelAudio(channel) {
        const { node, enabledLevel, enabled } = channel;
        if (!node) return;

        const now = node.context.currentTime;
        const target = enabled ? enabledLevel : 0;
        const fadeTime = target > 0 ? 0.8 : 0.015;
        node.gain.cancelScheduledValues(now);
        node.gain.setTargetAtTime(target, now, fadeTime);
    }

    function setEnabled(name, enabled, notify = true) {
        const channel = channels.get(name);
        if (!channel) return;

        channel.enabled = Boolean(enabled);
        markActive(channel.button, channel.enabled);
        channel.angel.classList.toggle("active", channel.enabled);
        channel.panel.dataset.enabled = String(channel.enabled);

        for (const control of channel.panel.querySelectorAll("input, button, select")) {
            control.disabled = !channel.enabled;
        }
        updateChannelAudio(channel);

        if (notify) {
            document.dispatchEvent(new CustomEvent("sound:channelchange", {
                detail: { channel: name, enabled: channel.enabled }
            }));
        }
    }

    function setupChannel(name, selector) {
        const panel = document.querySelector(selector);
        const button = document.querySelector(`.channel_button[data-channel="${name}"]`);
        const angel = document.querySelector(`.angel_overlay_${name}`);
        const channel = { panel, button, angel };
        channels.set(name, channel);

        setupSliders(panel);
        setupWaveButtons(panel);
        setupDials(panel);
        setEnabled(name, button.getAttribute("aria-pressed") === "true", false);
        button.addEventListener("click", () => setEnabled(name, !channel.enabled));
    }

    window.soundChannels = {
        isEnabled(name) {
            return channels.get(name)?.enabled === true;
        },

        setEnabled(name, enabled) {
            setEnabled(name, enabled);
        },

        registerGain(name, node, enabledLevel = 1) {
            const channel = channels.get(name);
            if (!channel || !node?.gain) return;

            node.gain.value = 0;
            channel.node = node;
            channel.enabledLevel = enabledLevel;
            updateChannelAudio(channel);
        }
    };

    setupChannel("left", ".noise_01");
    setupChannel("center", ".noise_03");
    setupChannel("right", ".noise_02");
})();
