const waveDuration = 580;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function ellipse(ctx, x, y, rx, ry, opacity) {
    ctx.globalAlpha = opacity;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
}

const gaussian = offset => Math.exp(-offset * offset);

function drawWave(ctx, x, y, width, t) {
    // A crest and a smaller trailing trough travel away from the impact point.
    const distance = Math.max(x, width - x) + 28;
    const travel = distance * (1 - (1 - Math.min(1, t / .9)) ** 1.62);
    const radius = clamp(width * .048, 13, 34);
    const left = Math.max(1, x - travel - 4);
    const right = Math.min(width - 1, x + travel + 4);
    const fade = Math.max(0, (t - .49) / .51);
    ctx.globalAlpha = .89 * (1 - fade * fade * (3 - 2 * fade));
    ctx.beginPath();
    for (let px = left; px <= right; px += 1.5) {
        const z = (travel - Math.abs(px - x)) / radius;
        const crest = gaussian((z - .65) / .62);
        const trough = gaussian((z - 1.8) / .84);
        ctx.lineTo(px, y + (4.6 - 2.1 * t) * (.76 * trough - crest));
    }
    ctx.stroke();

    if (t < .28) {
        const press = t / .28;
        ellipse(ctx, x, y, 3 + 14 * (1 - (1 - press) ** 3), 3.2 - 2.1 * press, .87 * (1 - press));
    }
}

// Only direct summary activation has an origin. A promotion link can still open
// its target through the native details API without starting a second effect.
export function attachDrop(summary, type) {
    const tile = summary.parentElement;
    let frame = null, canvas;

    function stop() {
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        canvas?.remove();
        canvas = null;
        window.removeEventListener('resize', stop);
    }

    function activate(event) {
        stop();
        if (tile.open || event.defaultPrevented) return;

        const { width, height, left, top } = summary.getBoundingClientRect();
        const icon = event.detail === 0 && summary.querySelector('.experience-toggle').getBoundingClientRect();
        const x = clamp((icon ? icon.left + icon.width / 2 : event.clientX) - left, 4, width - 4);
        const y = clamp((icon ? icon.top + icon.height / 2 : event.clientY) - top, 4, height - 7);
        const impact = height - 6.5;
        const flight = 80 + Math.sqrt(impact - y) * 11;

        // The browser changes details.open after the click handler returns.
        window.addEventListener('resize', stop);
        frame = requestAnimationFrame(start => {
            if (!tile.open) return stop();
            canvas = document.createElement('canvas');
            canvas.className = 'experience-drop';
            canvas.setAttribute('aria-hidden', 'true');
            const scale = Math.min(window.devicePixelRatio || 1, 2.5);
            canvas.width = Math.ceil(width * scale);
            canvas.height = Math.ceil(height * scale);
            const ctx = canvas.getContext('2d');
            if (!ctx) return stop();
            ctx.scale(scale, scale);
            ctx.fillStyle = ctx.strokeStyle = type === 'education' ? '#8b64b1' : '#398c79';
            ctx.lineWidth = 2.2;
            ctx.lineCap = ctx.lineJoin = 'round';
            summary.appendChild(canvas);

            function paint(now) {
                const elapsed = now - start;
                if (!tile.open || elapsed >= flight + waveDuration) return stop();
                ctx.clearRect(0, 0, width, height);
                if (elapsed < flight) {
                    const t = elapsed / flight;
                    const cy = y + (impact - y) * t * t;
                    const radius = 2.7 + 1.4 * Math.sin(Math.PI * t);
                    ellipse(ctx, x, cy, radius * .93, radius * (1 + .36 * t), .92);
                    ellipse(ctx, x, cy - 1.5, radius + 2, radius + 2, .1);
                } else {
                    drawWave(ctx, x, impact, width, (elapsed - flight) / waveDuration);
                }
                frame = requestAnimationFrame(paint);
            }
            paint(start);
        });
    }

    summary.addEventListener('click', activate);
    return () => {
        summary.removeEventListener('click', activate);
        stop();
    };
}
