/** Play money and the life bar. Smoking costs life; running out sends you back to the entrance. */
export interface PlayerLife {
  health: number;
  cash: number;
}

export const MAX_HEALTH = 100;
export const STARTING_CASH = 100;
export const SMOKING_DAMAGE = 5;
