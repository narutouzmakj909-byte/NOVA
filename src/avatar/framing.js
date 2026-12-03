// Bust framing: top of head -> upper chest, both shoulders in view, no waist.
// Pure math (no Three.js) so it is unit-testable. All inputs are metres in model space.
//   top      highest point of the model's head/hair
//   bottom   lower edge of the shot (upper-chest landmark)
//   halfW    half the width that must stay visible (shoulders + margin)
//   fov      camera vertical field of view, degrees
//   aspect   canvas width / height
// Vertical need is fixed by top/bottom. If the canvas is too narrow to hold the shoulders the
// shot grows taller, but never beyond `maxGrow` x the base height (so the waist is not shown);
// beyond that the shoulders are allowed to touch the edge instead.
// `insetTop` / `insetBottom` are the fractions (0..1) of the canvas height covered by UI (header, mic).
// The bust is framed inside the free band between them; the canvas itself stays full-screen.
export function computeFraming({ top, bottom, halfW, fov = 26, aspect = 0.75, maxGrow = 1.2, insetTop = 0, insetBottom = 0 }) {
  const free = Math.max(0.3, 1 - insetTop - insetBottom);            // fraction of canvas height that is free
  const regionAspect = aspect / free;                                // width / free-band height
  const baseH = top - bottom;
  const needH = (2 * halfW) / Math.max(regionAspect, 0.05);
  const regionH = Math.min(Math.max(baseH, needH), baseH * maxGrow); // model metres shown in the free band
  const regionCenter = top - regionH / 2;
  const visibleH = regionH / free;                                   // model metres across the WHOLE canvas height
  // the free band's centre sits (insetTop - insetBottom)/2 of the canvas below the canvas centre
  const centerY = regionCenter + ((insetTop - insetBottom) / 2) * visibleH;
  const distance = (visibleH / 2) / Math.tan((fov * Math.PI) / 360);
  return { centerY, distance, visibleH, visibleW: visibleH * aspect, regionH, regionCenter, shouldersClipped: needH > baseH * maxGrow };
}
// Derive landmarks from VRM humanoid bone heights + model bounds.
export function landmarksFromBones({ boxTopY, chestY, upperArmX }) {
  return { top: boxTopY + 0.03, bottom: chestY, halfW: (Math.abs(upperArmX) + 0.09) * 1.08 };
}

// Where a model-space height lands on screen, as a fraction of canvas height (0 = top edge, 1 = bottom edge).
export function projectY(y, f) { return 0.5 - (y - f.centerY) / f.visibleH; }
// The lower body is faded into the background starting at the chest line, fully opaque `gap` (fraction of
// screen height) further down, so the waist/hips/legs can never be seen even on tall canvases.
export function fadeBand(f, chestY, gap = 0.1) {
  const a = Math.min(0.98, Math.max(0.3, projectY(chestY, f)));
  return { start: a, end: Math.min(1, a + gap) };
}
