// The artwork uses concept pixels. The three airborne drops sit above the
// continuous jet. Sample their paint before uncovering the paving behind them.
const spray = [
  { x: 628, y: 565, w: 8, h: 5, startX: 627, startY: 578, travel: 10, rise: 11, phase: 6 },
  { x: 628, y: 571, w: 6, h: 5, startX: 628, startY: 580, travel: 7, rise: 7, phase: 2 },
  { x: 622, y: 572, w: 5, h: 4, startX: 627, startY: 579, travel: -8, rise: 6, phase: 9 },
];

export const fountainArt = { x: 607, y: 561, width: 39, height: 70, frames: 12 };

export function prepareFountain(ground: CanvasRenderingContext2D) {
  const { x, y, width, height, frames } = fountainArt;
  const sheet = document.createElement("canvas");
  sheet.width = width * frames;
  sheet.height = height;
  const ctx = sheet.getContext("2d")!;
  const drops = spray.map(drop => {
    const sample = ground.getImageData(drop.x - 1, drop.y, drop.w + 2, drop.h);
    const cutout = document.createElement("canvas");
    cutout.width = drop.w;
    cutout.height = drop.h;
    const ink = cutout.getContext("2d")!;
    const pixels = ink.createImageData(drop.w, drop.h);
    for (let row = 0; row < drop.h; row++) {
      const left = row * sample.width * 4;
      const right = left + (drop.w + 1) * 4;
      for (let col = 0; col < drop.w; col++) {
        const pos = left + (col + 1) * 4;
        const dest = (row * drop.w + col) * 4;
        const t = (col + 1) / (drop.w + 1);
        // Interpolate across this row so horizontal mortar lines stay in place.
        const paving = [0, 1, 2].map(c => sample.data[left + c] * (1 - t) + sample.data[right + c] * t);
        const alpha = Math.min(1, (sample.data[pos + 2] - paving[2]) / Math.max(1, 250 - paving[2]));
        if (alpha < 0.09) continue;
        for (let c = 0; c < 3; c++) {
          pixels.data[dest + c] = paving[c] + (sample.data[pos + c] - paving[c]) / alpha;
          sample.data[pos + c] = paving[c];
        }
        pixels.data[dest + 3] = 255 * alpha;
      }
    }
    ground.putImageData(sample, drop.x - 1, drop.y);
    ink.putImageData(pixels, 0, 0);
    return cutout;
  });

  // Narrow spillways lead from the upper cup to the middle tier, then to
  // the pool. Offset their arrivals so the two sides don't flash together.
  const falls = [[616.5, 596, 7, 7], [635, 597, 7, 2], [612, 616, 12, 9], [641, 616, 12, 3]];
  for (let frame = 0; frame < frames; frame++) {
    ctx.setTransform(1, 0, 0, 1, frame * width - x, -y);
    spray.forEach((drop, i) => {
      const t = ((frame + drop.phase) % frames) / frames;
      ctx.globalAlpha = Math.min(1, t * 6, (1 - t) * 6);
      ctx.drawImage(drops[i], Math.round(drop.startX + drop.travel * t - drop.w / 2),
        Math.round(drop.startY - 4 * drop.rise * t * (1 - t) - drop.h / 2));
    });
    for (const [streamX, top, length, phase] of falls) {
      const t = ((frame + phase) % frames) / frames;
      ctx.globalAlpha = 0.78 * Math.min(1, t * 6, (1 - t) * 6);
      ctx.drawImage(drops[0], Math.round(streamX + t), Math.round(top + length * t * t), 2, 3);
    }
  }
  return sheet;
}
