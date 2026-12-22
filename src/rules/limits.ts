/**
 * Every limit the world rules use, in one place. Each value has its reason.
 * Do not change a value to make findings go away: change it only when the
 * reason below turns out to be wrong.
 */
export const LIMITS = {
  /** Step length, s. The page and the game's tests step at 60 Hz. */
  dt: 1 / 60,

  /**
   * inside-building: seconds a centre may stay inside a building before it counts.
   * The game's collide() pushes a centre out in the same step, so a centre inside
   * a wall at the end of a step should already be rare; 0.25 s (15 steps) allows
   * for a brief tug of war between a wall push and a car push without reporting it.
   */
  insideMinSeconds: 0.25,

  /**
   * jump: metres a body may move in one step beyond what its speed allows.
   * Allowed pushes that are not speed: a car-car separation moves each car up to
   * half of 2.0 m, a car moves a person up to 1.45 m, and a wall push up to the
   * body radius (1.0 m). 2.0 m covers one car push plus one wall push; more than
   * that is a teleport.
   */
  jumpSlackMetres: 2.0,

  /**
   * overlap: how deep two car capsules must overlap, m. The game separates any
   * overlap at once, so a depth of a full car radius (1.0 m, half the car's width)
   * means separation is not working.
   */
  overlapDepthMetres: 1.0,
  /** overlap: how long, s. Half a second rules out one hard hit resolved over a few steps. */
  overlapMinSeconds: 0.5,

  /** stuck: below this speed a car counts as not moving, m/s. A walking pace is 4 m/s. */
  stuckSpeed: 0.5,
  /**
   * stuck: how long, s. The game's Driver backs off a wall after 1.2 s and traffic
   * waits behind other cars, so 20 s without moving is past any designed pause.
   */
  stuckMinSeconds: 20,
  /** stuck: a police car this close to its goal may stand still on purpose, m. The game's own arrival radius is 10 m. */
  policeGoalNearMetres: 12,

  /**
   * endless-night: seconds of game time before a night that a trying player has
   * not finished is reported. The game's own test bot finishes most nights within
   * 360 s; 900 s is two and a half times that.
   */
  nightLimitSeconds: 900,

  /** How often a state hash is taken, in steps (once a second at 60 Hz). */
  hashEverySteps: 60,
} as const;
