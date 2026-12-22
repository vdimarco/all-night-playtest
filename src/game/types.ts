/**
 * The parts of the game's simulation that the Players use, typed by shape.
 * The game's own types cannot be imported: its sources are not part of this
 * project and its import style does not type-check here.
 */

export interface Vec2 {
  x: number;
  z: number;
}

export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface CarState {
  pos: Vec2;
  vel: Vec2;
  heading: number;
  damage: number;
}

export interface CarInput {
  throttle: number;
  steer: number;
  handbrake: boolean;
}

export interface PlayerInput extends CarInput {
  swap: boolean;
  exit?: boolean;
}

export interface Block {
  rect: Rect;
  alley: Rect | null;
}

export interface City {
  seed: number;
  i0: number;
  j0: number;
  n: number;
  blockSize: number;
  roadWidth: number;
  blocks: Block[];
  buildings: Array<{ rect: Rect; height: number }>;
  safehouses: Vec2[];
  spawn: Vec2;
}

export interface JobSite {
  id: string;
  pos: Vec2;
}

export interface DriverLike {
  goal: Vec2 | null;
  cruise: number;
  setGoal(goal: Vec2 | null): void;
  setGoalIfFar(goal: Vec2, threshold: number): void;
  update(car: CarState, city: City, dt: number, directRange?: number, closed?: ReadonlySet<string>): CarInput;
}

export interface PoliceUnit {
  id: number;
  car: CarState;
  driver: DriverLike;
  mode: string;
}

export interface TrafficCar {
  id: number;
  car: CarState;
  stunned: number;
  braking: boolean;
}

export interface ParkedCar {
  id: number;
  car: CarState;
}

export interface Roadblock {
  node: { i: number; j: number };
  rect: Rect;
}

export interface GameLike {
  readonly city: City;
  phase: string;
  time: number;
  jobs: JobSite[];
  job: JobSite | null;
  player: CarState;
  vehicle: CarState;
  onFoot: boolean;
  parked: ParkedCar[];
  units: PoliceUnit[];
  roadblocks: Roadblock[];
  traffic: { cars: TrafficCar[] };
  heat: number;
  budget: number;
  robTimer: number;
  bustTimer: number;
  unseenFor: number;
  spottedFor: number;
  witnessFor: number;
  events: unknown[];
  readonly over: boolean;
  selectJob(id: string): void;
  step(dt: number, input: PlayerInput): void;
}

export interface CarSpec {
  radius: number;
  half: number;
}

/** What the bundled game module exports. */
export interface GameModule {
  generateCity(seed: number): City;
  newCampaign(): { night: number };
  Game: new (city: City, campaign: { night: number }) => GameLike;
  Driver: new () => DriverLike;
  PLAYER_CAR: CarSpec;
  PERSON_RADIUS: number;
  EXIT_SPEED: number;
  ENTER_RANGE: number;
}
