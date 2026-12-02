const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
const lerp = (a, b, amount) => a + (b - a) * amount;
const center = (rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
const easeInOut = (amount) => amount < .5
  ? 4 * amount ** 3
  : 1 - (-2 * amount + 2) ** 3 / 2;
const easeOut = (amount) => 1 - (1 - amount) ** 3;

function beside(rect, gap, fits) {
  const { x, y } = center(rect);
  const candidates = [
    { x: rect.x + rect.width + gap, y },
    { x: rect.x - gap, y },
    { x, y: rect.y - gap },
    { x, y: rect.y + rect.height + gap },
  ];
  return candidates.find(fits);
}

export function makeFlightPlan({ kind, target, waypoint, origin, width, height }) {
  if (!target || width < 220 || height < 180) return null;
  const size = clamp(Math.min(width, height) * .16, 92, 144);
  const margin = size * .62 + 5;
  const fits = ({ x, y }) => x >= margin && y >= margin && x <= width - margin && y <= height - margin;
  const bound = ({ x, y }, inset = margin) => ({ x: clamp(x, inset, width - inset), y: clamp(y, inset, height - inset) });
  const dockScale = .38;
  const end = kind === "complete" ? bound(center(target), margin * dockScale) : beside(target, margin + 9, fits);
  if (!end) return null;

  const launch = origin ? bound(center(origin), margin * .62) : bound({ x: end.x - 86, y: end.y + 124 });
  const segments = [];
  const travel = (from, to, duration, lift, fromScale = 1, toScale = 1) => {
    // The old guide leans back before following a quadratic arc. Keep the
    // anticipation and bank, with a separate rest at the control or part.
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const backoff = clamp(distance * .04, 5, 24);
    const back = bound({
      x: from.x - (to.x - from.x) / Math.max(distance, 1) * backoff,
      y: from.y - (to.y - from.y) / Math.max(distance, 1) * backoff + 5,
    }, margin * fromScale);
    segments.push({
      from, to, back, duration, fromScale, toScale,
      control: bound({ x: (back.x + to.x) / 2, y: Math.min(back.y, to.y) - lift }),
    });
  };
  const rest = (at, duration, clip, scale = 1) => { segments.push({ at, duration, clip, scale }); };

  if (kind === "welcome") {
    const entry = bound({ x: width - margin * 1.25, y: end.y - clamp(height * .17, 76, 190) });
    travel(entry, end, 1030, 170, .6, 1);
    rest(end, 570, "wave");
  } else if (kind === "build") {
    if (waypoint) {
      const notice = bound(center(waypoint));
      travel(launch, notice, 790, 135, .62, 1.04);
      rest(notice, 240, "thumbsup", 1.04);
      travel(notice, end, 820, 118, 1.04, .92);
    } else {
      travel(launch, end, 740, 110, .62, .92);
    }
    rest(end, 510, "thumbsup", .92);
  } else if (kind === "complete") {
    const dock = center(target);
    const start = origin ? launch : bound({ x: dock.x + 108, y: dock.y - 110 });
    const high = bound({ x: dock.x + Math.min(width * .33, 420), y: dock.y - Math.min(height * .30, 230) });
    travel(start, high, 650, 145, .62, 1.11);
    rest(high, 380, "dance", 1.11);
    travel(high, end, 670, 78, 1.11, dockScale);
  } else return null;

  return { size, segments, duration: segments.reduce((total, { duration }) => total + duration, 0) };
}

export function flightPose(plan, elapsed) {
  if (elapsed < 0 || elapsed >= plan.duration) return null;
  let local = elapsed;
  const segment = plan.segments.find(({ duration }) => {
    if (local < duration) return true;
    local -= duration;
    return false;
  });
  const amount = local / segment.duration;
  const opacity = Math.min(easeOut(clamp(elapsed / 160, 0, 1)), clamp((plan.duration - elapsed) / 225, 0, 1));
  if (segment.at) {
    const bob = Math.sin(Math.PI * amount) * Math.sin(Math.PI * amount * 2);
    return { x: segment.at.x, y: segment.at.y - bob * 7,
      scale: segment.scale + bob * .048, bank: -5 * bob, clip: segment.clip, clipTime: local, opacity };
  }

  const { from, to, back, control, fromScale, toScale } = segment;
  const direction = Math.sign(to.x - from.x);
  const anticipation = .13;
  if (amount < anticipation) {
    const pull = easeInOut(amount / anticipation);
    return { x: lerp(from.x, back.x, pull), y: lerp(from.y, back.y, pull),
      scale: fromScale * (1 - .12 * pull), bank: -9 * direction * pull, clip: "idle", clipTime: elapsed, opacity };
  }
  const glide = easeInOut((amount - anticipation) / (1 - anticipation));
  const inverse = 1 - glide;
  const arc = (start, middle, end) => inverse ** 2 * start + 2 * inverse * glide * middle + glide ** 2 * end;
  return { x: arc(back.x, control.x, to.x), y: arc(back.y, control.y, to.y),
    scale: lerp(fromScale * .88, toScale, glide) + Math.sin(Math.PI * glide) * .10,
    bank: 15 * direction * Math.sin(Math.PI * glide), clip: "idle", clipTime: elapsed, opacity };
}
