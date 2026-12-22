/** Code-unit order, the same on every machine and locale. */
export const byCodeUnit = (a: string, b: string): number => {
  if (a < b) return -1;
  return a > b ? 1 : 0;
};
