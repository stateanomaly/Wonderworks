"use strict";

function screenRect(rect, content, zoom) {
  if (!rect || ![rect.x, rect.y, rect.width, rect.height, zoom].every(Number.isFinite) || zoom <= 0) return null;
  const { x, y, width, height } = rect;
  if (width <= 0 || height <= 0 || x < 0 || y < 0 ||
      (x + width) * zoom > content.width + 1 || (y + height) * zoom > content.height + 1) return null;
  return { x: content.x + x * zoom, y: content.y + y * zoom, width: width * zoom, height: height * zoom };
}

function blenderWaypoint(blender, parent, area) {
  if (!blender) return null;
  const left = Math.max(blender.x, area.x);
  const right = Math.min(blender.x + blender.width, area.x + area.width);
  const top = Math.max(blender.y, area.y);
  const bottom = Math.min(blender.y + blender.height, area.y + area.height);
  // Use a visible portion of the actual Blender window, including when
  // Wonderworks overlaps one edge. This conveys where to look, not 3D position.
  const regions = [
    { x: Math.max(left, parent.x + parent.width), y: top, right, bottom },
    { x: left, y: top, right: Math.min(right, parent.x), bottom },
    { x: left, y: Math.max(top, parent.y + parent.height), right, bottom },
    { x: left, y: top, right, bottom: Math.min(bottom, parent.y) },
  ].map(({ x, y, right, bottom }) => ({ x, y, width: right - x, height: bottom - y }))
    .filter(({ width, height }) => width >= 120 && height >= 120)
    .sort((a, b) => b.width * b.height - a.width * a.height);
  const visible = regions[0];
  return visible ? { x: visible.x + visible.width * 0.42 - 12, y: visible.y + visible.height * 0.45 - 12, width: 24, height: 24 } : null;
}

module.exports = { screenRect, blenderWaypoint };
