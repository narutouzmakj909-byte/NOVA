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
export function computeFraming({ top, bottom, halfW, fov = 26, aspect = 0.75, maxGrow = 1.2 }) {
  const baseH = top - bottom;
  const needH = (2 * halfW) / Math.max(aspect, 0.05);
  const visibleH = Math.min(Math.max(baseH, needH), baseH * maxGrow);
  // Keep the head near the top: anchor the shot to `top`, not the centre, when it grew downward.
  const centerY = top - visibleH / 2;
  const distance = (visibleH / 2) / Math.tan((fov * Math.PI) / 360);
  return { centerY, distance, visibleH, visibleW: visibleH * aspect, shouldersClipped: needH > baseH * maxGrow };
}
// Derive landmarks from VRM humanoid bone heights + model bounds.
export function landmarksFromBones({ boxTopY, chestY, upperArmX }) {
  return { top: boxTopY + 0.03, bottom: chestY, halfW: (Math.abs(upperArmX) + 0.09) * 1.08 };
}
