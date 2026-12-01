import frames from "../art/frames.json";
import spriteSheet from "../art/sprites.webp";
import type { Sprite } from "./worldArt";

/** One sprite from the map's sheet, fitted into a square of `size` CSS pixels. */
export default function SpriteIcon({
  sprite,
  size = 24,
  className,
}: {
  sprite: Sprite;
  size?: number;
  className?: string;
}) {
  const [x, y, w, h] = frames[sprite];
  const scale = size / Math.max(w, h);
  return (
    <span
      className={className ? `sprite-icon ${className}` : "sprite-icon"}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg width={w * scale} height={h * scale} viewBox={`${x} ${y} ${w} ${h}`}>
        <image href={spriteSheet} />
      </svg>
    </span>
  );
}
