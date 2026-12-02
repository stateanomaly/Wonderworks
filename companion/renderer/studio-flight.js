import { flightPose, makeFlightPlan } from "./studio-flight-motion.js";

const sprite = document.getElementById("flight-rivet");
const still = document.getElementById("flight-rivet-still");
const canvas = sprite.getContext("2d");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const clips = new Map();
const frameCounts = { idle: 48, wave: 40, thumbsup: 32, dance: 48 };
let generation = 0;
let frame = 0;
let lastFrame;

function loadClip(clip) {
  if (!clips.has(clip)) {
    const frames = [];
    for (let index = 0; index < frameCounts[clip]; index += 2) {
      const image = new Image();
      image.src = `./assets/rivet/${clip}/frame_${String(index).padStart(4, "0")}.png`;
      frames.push(image);
    }
    clips.set(clip, frames);
  }
  return clips.get(clip);
}

function paint(image) {
  if (image === lastFrame || !image.complete || !image.naturalWidth) return;
  canvas.clearRect(0, 0, sprite.width, sprite.height);
  canvas.drawImage(image, 0, 0, sprite.width, sprite.height);
  lastFrame = image;
}

function stop() {
  generation += 1;
  cancelAnimationFrame(frame);
  frame = 0;
  sprite.hidden = true;
}

function start(cue) {
  stop();
  if (reducedMotion.matches || !canvas || !still.complete || !still.naturalWidth) return 0;
  const plan = makeFlightPlan({ ...cue, width: innerWidth, height: innerHeight });
  if (!plan) return 0;
  paint(still);
  loadClip("idle");
  for (const segment of plan.segments) {
    if (segment.clip) loadClip(segment.clip);
  }
  const current = generation;
  const started = performance.now();
  sprite.style.width = `${plan.size}px`;
  sprite.style.height = `${plan.size}px`;
  const tick = (now) => {
    if (current !== generation) return;
    const elapsed = Math.max(0, now - started);
    const pose = flightPose(plan, elapsed);
    if (!pose) return stop();
    const frames = clips.get(pose.clip);
    // Keep painting the previous frame if the next local sprite is still loading.
    paint(frames[Math.floor(pose.clipTime * .012) % frames.length]);
    sprite.hidden = false;
    sprite.style.opacity = pose.opacity;
    const { x, y, scale, bank } = pose;
    sprite.style.transform = `translate(${x - plan.size / 2}px, ${y - plan.size / 2}px) rotate(${bank}deg) scale(${scale})`;
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return plan.duration;
}

reducedMotion.addEventListener("change", stop);
window.addEventListener("pagehide", stop);
window.rivetFlight = Object.freeze({ start, stop });
