/**
 * Shared shapes for the resort. The client renders them; the server and client prediction collide with them.
 * Coordinates are metres: +x east, +z south, y up. Yaw `ry` faces the direction (sin ry, cos ry).
 */
export interface Box {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  oriented?: { x: number; z: number; sin: number; cos: number; halfWidth: number; halfLength: number };
}

export const BENCH_SEAT_HEIGHT = 0.48;

export interface Seat {
  feetForward?:number;
  id: string;
  x: number;
  z: number;
  /** Cushion height in metres; omitted for a standard bench height. */
  height?: number;
  /** Offset the rendered pelvis along the seat facing direction; positive is toward the front. */
  forward?: number;
  /** Sun loungers use a supported recline while retaining the shared seat protocol. */
  pose?: 'recline';
  /** Facing direction when seated. */
  ry: number;
}
