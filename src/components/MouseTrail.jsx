import { useEffect, useRef } from 'react';

const COLORS = ['#5eead4', '#bfdbfe', '#fbcfe8'];
const SWEEP_MS = 1000;
const SPARK_COUNT = 60;

const createParticle = (x, y, start, spark = false) => ({
    x, y, start,
    duration: spark ? 380 + Math.random() * 260 : 1000,
    size: spark ? 2 + Math.random() * 3 : 2 + Math.random() * 8,
    driftX: (Math.random() * 2 - 1) * (spark ? 14 : 60),
    driftY: spark ? -18 - Math.random() * 28 : Math.random() * 120 - 60,
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
    opacity: spark ? 0.75 : 0.4,
});

// Follow the text in reading order, including any lines created by wrapping.
function sparkAt(lines, distance, start) {
    for (const line of lines) {
        if (distance <= line.width) {
            return createParticle(line.left + distance, line.top + line.height * .25, start, true);
        }
        distance -= line.width;
    }
}

const MouseTrail = ({ greetingRef }) => {
    const canvasRef = useRef(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const greeting = greetingRef.current;
        const text = document.createRange();
        text.selectNodeContents(greeting);
        let particles = [];
        let frame = null;
        let sweepStart = null;
        let nextSpark = 0;

        function setSize() {
            const scale = Math.min(window.devicePixelRatio || 1, 2);
            canvas.width = Math.ceil(canvas.clientWidth * scale);
            canvas.height = Math.ceil(canvas.clientHeight * scale);
            ctx.setTransform(scale, 0, 0, scale, 0, 0);
            particles = [];
        }

        function emitSparks(now) {
            // Measure only during the sweep so a font swap or rotation keeps the source aligned.
            const lines = Array.from(text.getClientRects());
            const width = lines.reduce((sum, line) => sum + line.width, 0);
            while (nextSpark < SPARK_COUNT) {
                const progress = nextSpark / (SPARK_COUNT - 1);
                const start = sweepStart + progress * SWEEP_MS;
                if (start > now) break;
                const spark = sparkAt(lines, width * progress, start);
                if (spark) particles.push(spark);
                nextSpark++;
            }
            if (nextSpark === SPARK_COUNT) sweepStart = null;
        }

        function animate(now) {
            if (sweepStart !== null) emitSparks(now);
            ctx.clearRect(0, 0, canvas.width, canvas.height);

            particles = particles.filter(p => {
                const t = Math.max(0, (now - p.start) / p.duration);
                if (t >= 1) return false;

                ctx.fillStyle = p.color;
                ctx.globalAlpha = p.opacity * (1 - t);
                ctx.beginPath();
                ctx.arc(p.x + p.driftX * t, p.y + p.driftY * t, p.size * (1 - t), 0, Math.PI * 2);
                ctx.fill();
                return true;
            });

            frame = particles.length || sweepStart !== null ? requestAnimationFrame(animate) : null;
        }

        function startSweep(event) {
            if (event.animationName !== 'fade-in') return;
            sweepStart = performance.now();
            if (frame === null) frame = requestAnimationFrame(animate);
        }

        function handleMouseMove(event) {
            particles.push(createParticle(event.clientX, event.clientY, performance.now()));
            if (frame === null) frame = requestAnimationFrame(animate);
        }

        setSize();
        greeting.addEventListener('animationend', startSweep, { once: true });
        window.addEventListener('resize', setSize);
        window.addEventListener('mousemove', handleMouseMove);

        return () => {
            if (frame !== null) cancelAnimationFrame(frame);
            greeting.removeEventListener('animationend', startSweep);
            window.removeEventListener('resize', setSize);
            window.removeEventListener('mousemove', handleMouseMove);
        };
    }, [greetingRef]);

    return <canvas ref={canvasRef} className="mouse-trail" aria-hidden="true" />;
};

export default MouseTrail;
