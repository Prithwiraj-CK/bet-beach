/** Fixed simulation tick used by the server match and by client prediction. */
export const TICK_RATE = 20;
export const TICK_DT = 1 / TICK_RATE;

export const WALK_SPEED = 3.6;
export const CROUCH_SPEED = 1.25;
export const RUN_SPEED = 9.3;
export const PLAYER_RADIUS = 0.32;
export const JUMP_TICKS = 19;
export const JUMP_HEIGHT = 0.45;
/** Fraction of the jump reserved for the push-off and the instant the feet touch down. */
export const JUMP_TAKEOFF = 0.12;
export const JUMP_TOUCHDOWN = 0.75;

export const MAX_PLAYERS_PER_INSTANCE = 20;
/** An empty instance is closed after this many ticks. */
export const EMPTY_INSTANCE_TICKS = TICK_RATE * 30;

export const CHAT_RADIUS = 22;
export const CHAT_MAX_LENGTH = 240;
export const CHAT_MIN_INTERVAL_TICKS = 8; // 0.4 s

export const INTERACT_RADIUS = 3;
export const SEAT_RADIUS = 2.2;
export const INVITE_TIMEOUT_TICKS = TICK_RATE * 15;

/** Server accepts at most this many queued inputs per player (older ones are dropped). */
export const INPUT_QUEUE_MAX = 8;
/** Inputs a player may "bank" to absorb network jitter (anti speed-hack: long-run average is 1 per tick). */
export const INPUT_ALLOWANCE_MAX = 3;

/** Voice: subscribe inside CONNECT, unsubscribe beyond DISCONNECT (hysteresis). Silent at MAX. */
export const VOICE_CONNECT_RADIUS = 30;
export const VOICE_DISCONNECT_RADIUS = 38;
export const VOICE_MAX_DISTANCE = 26;

/** Players further than this are not drawn by clients (they still exist in the snapshot). */
export const VIEW_RADIUS = 120;
