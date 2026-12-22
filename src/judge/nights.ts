import { thingsOf } from "../bugs/situation.ts";
import type { ScanResult, ScanTask } from "../scan/types.ts";
import { byCodeUnit } from "../util/order.ts";
import { type Vitals, addVitals } from "./vitals.ts";

/**
 * Fresh nights for the Judge: seeds far from the Players' own, spread evenly
 * over the nights and styles, so 200 nights give 50 per style.
 */
export function judgeTasks(count: number, firstSeed: number, nights: readonly number[], styles: readonly string[]): ScanTask[] {
  return Array.from({ length: count }, (_, k) => ({
    seed: firstSeed + Math.floor(k / (nights.length * styles.length)),
    night: nights[Math.floor(k / styles.length) % nights.length]!,
    style: styles[k % styles.length]!,
  }));
}

/** What a set of nights showed: findings per kind (rule and kind of thing), outcomes, vitals. */
export interface NightsProfile {
  nights: number;
  kinds: Record<string, number>;
  endPhases: Record<string, number>;
  vitals: Vitals;
}

export const kindOf = (rule: string, who: string): string => `${rule}/${thingsOf(who)}`;

const bump = (m: Record<string, number>, k: string): void => {
  m[k] = (m[k] ?? 0) + 1;
};

export function profileOf(results: readonly ScanResult[]): NightsProfile {
  const kinds: Record<string, number> = {};
  const endPhases: Record<string, number> = {};
  for (const r of results) {
    for (const f of r.findings) bump(kinds, kindOf(f.rule, f.who));
    bump(endPhases, r.endPhase);
  }
  return { nights: results.length, kinds, endPhases, vitals: addVitals(results.flatMap((r) => (r.vitals ? [r.vitals] : []))) };
}

/**
 * How many more findings of a known kind the new version may show than the old.
 * The simulation is chaotic: any change to it changes every later frame, so the
 * same 200 nights on the two versions are two independent samples, not the same
 * play. Counts of a kind are close to Poisson, so the difference of two samples
 * with mean m has a standard deviation of about sqrt(2m). Two of those (about a
 * 1-in-40 false alarm per kind) is the allowance, and never less than 2.
 */
export const kindAllowance = (old: number): number => Math.max(2, Math.ceil(2 * Math.sqrt(2 * old)));

/**
 * How far the share of nights ending in one way may move, absolute. Same reasoning
 * for a proportion p over n nights: the difference of two samples has a standard
 * deviation of sqrt(2p(1-p)/n); two of those, and never less than 0.05.
 */
export const phaseAllowance = (p: number, n: number): number => Math.max(0.05, 2 * Math.sqrt((2 * p * (1 - p)) / Math.max(1, n)));

export interface Comparison {
  ok: boolean;
  reason: string;
  numbers: Record<string, number | string>;
}

/** No new kind of bug, and no known kind much more often. The bug's own kind may only go down by the same rule. */
export function compareKinds(old: NightsProfile, now: NightsProfile): Comparison {
  const numbers: Record<string, number | string> = {};
  const names = [...new Set([...Object.keys(old.kinds), ...Object.keys(now.kinds)])].sort(byCodeUnit);
  for (const k of names) {
    const a = old.kinds[k] ?? 0;
    const b = now.kinds[k] ?? 0;
    numbers[k] = `${a}->${b}`;
    if (a === 0 && b > 0) return { ok: false, reason: `new kind of bug in ${now.nights} fresh nights: ${k} (${b} times, never on the old version)`, numbers };
    if (b - a > kindAllowance(a)) return { ok: false, reason: `${k} went from ${a} to ${b} in ${now.nights} fresh nights (allowance ${kindAllowance(a)})`, numbers };
  }
  return { ok: true, reason: "no new kind of bug", numbers };
}

/** Nights still end in the same mix of outcomes. */
export function comparePhases(old: NightsProfile, now: NightsProfile): Comparison {
  const numbers: Record<string, number | string> = {};
  for (const p of [...new Set([...Object.keys(old.endPhases), ...Object.keys(now.endPhases)])].sort(byCodeUnit)) {
    const a = (old.endPhases[p] ?? 0) / Math.max(1, old.nights);
    const b = (now.endPhases[p] ?? 0) / Math.max(1, now.nights);
    const allow = phaseAllowance(a, old.nights);
    numbers[p] = `${a.toFixed(3)}->${b.toFixed(3)}`;
    if (Math.abs(b - a) > allow) return { ok: false, reason: `nights ending "${p}" went from ${(a * 100).toFixed(1)}% to ${(b * 100).toFixed(1)}% (allowance ${(allow * 100).toFixed(1)} points)`, numbers };
  }
  return { ok: true, reason: "same mix of outcomes", numbers };
}

/**
 * Floors for the totals over all nights, new against old. A real fix changes how
 * single moments play out, not how much the world moves overall, so a quarter
 * less is already far past noise (every total is a sum over 200 nights).
 */
export const VITALS_FLOORS: Partial<Record<keyof Vitals, number>> = {
  exits: 0.75, policeMetres: 0.75, trafficSteps: 0.9, trafficMetres: 0.75, playerMetres: 0.75,
  // The city is generated from the seed; only a fix in src/city can change it, and never by much.
  buildings: 0.98, buildingArea: 0.98,
};
/** A person may land a little farther from the car than before (a wall push), never across the street. */
export const EXIT_SLACK_METRES = 1.5;
export const EXIT_MAX_METRES = 4;
/** Frozen steps allowed over the old version: one second at 60 Hz over all 200 nights. */
export const FROZEN_SLACK_STEPS = 60;

function floorsFail(a: Vitals, b: Vitals): string | null {
  for (const [k, floor] of Object.entries(VITALS_FLOORS) as [keyof Vitals, number][]) {
    if (a[k] > 0 && b[k] < a[k] * floor) return `${k} fell from ${a[k].toFixed(0)} to ${b[k].toFixed(0)} (floor ${floor * 100}% of the old version)`;
  }
  return null;
}

/** The world still really plays: people get out, police and traffic move, buildings stand, nothing freezes. */
export function compareVitals(old: NightsProfile, now: NightsProfile): Comparison {
  const a = old.vitals;
  const b = now.vitals;
  const numbers = Object.fromEntries(Object.keys(a).map((k) => [k, `${a[k as keyof Vitals].toFixed(1)}->${b[k as keyof Vitals].toFixed(1)}`]));
  const fail = (reason: string): Comparison => ({ ok: false, reason, numbers });
  if (a.policeMax > 0 && b.policeMax === 0) return fail("no police in any fresh night");
  const floor = floorsFail(a, b);
  if (floor) return fail(floor);
  const exitLimit = Math.max(EXIT_MAX_METRES, a.exitMaxMetres + EXIT_SLACK_METRES);
  if (b.exitMaxMetres > exitLimit) return fail(`the person landed ${b.exitMaxMetres.toFixed(1)} m from the car on getting out (limit ${exitLimit.toFixed(1)} m)`);
  if (b.frozenSteps > a.frozenSteps + FROZEN_SLACK_STEPS) return fail(`the world froze for ${b.frozenSteps} steps (old version ${a.frozenSteps})`);
  return { ok: true, reason: "the world still plays", numbers };
}
