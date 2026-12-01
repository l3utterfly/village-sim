// The hoist and pole are painted on the map just left of this strip.
export const campFlagArt = { x: 160, y: 150, width: 29, height: 23, frames: 12 };

export function prepareCampFlag(ground: CanvasRenderingContext2D) {
  const { x, y, width, height, frames } = campFlagArt;
  const clearing = ground.getImageData(x, y, width, height);
  const sheet = document.createElement("canvas");
  sheet.width = width * frames;
  sheet.height = height;
  const ctx = sheet.getContext("2d")!;
  const poses = ctx.createImageData(sheet.width, height);

  for (let col = 0; col < width; col++) {
    let top = height;
    let bottom = -1;
    for (let row = 3; row <= 19; row++) {
      const i = (row * width + col) * 4;
      // Warm red cloth stands out against the olive clearing.
      if (clearing.data[i] - clearing.data[i + 1] > 18) {
        top = Math.min(top, row);
        bottom = row;
      }
    }
    if (bottom < top) continue;

    const along = col / (width - 1);
    for (let frame = 0; frame < frames; frame++) {
      // Advance the crest toward the tip; the first cloth column stays pinned.
      const phase = 2 * Math.PI * (frame / frames - along * 0.8);
      const shift = Math.round(3 * along * Math.sin(phase));
      for (let row = top; row <= bottom; row++) {
        const src = (row * width + col) * 4;
        const dst = ((row + shift) * sheet.width + frame * width + col) * 4;
        poses.data.set(clearing.data.subarray(src, src + 4), dst);
      }
    }

    // Reveal the clearing behind this column using grass from either edge.
    const above = ((top - 1) * width + col) * 4;
    const below = ((bottom + 1) * width + col) * 4;
    for (let row = top; row <= bottom; row++) {
      const mix = (row - top + 1) / (bottom - top + 2);
      const i = (row * width + col) * 4;
      for (let c = 0; c < 3; c++) {
        clearing.data[i + c] = clearing.data[above + c] * (1 - mix) + clearing.data[below + c] * mix;
      }
    }
  }
  ctx.putImageData(poses, 0, 0);
  ground.putImageData(clearing, x, y);
  return sheet;
}
