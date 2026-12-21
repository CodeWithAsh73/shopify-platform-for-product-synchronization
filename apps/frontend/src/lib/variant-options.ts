export type OptionInput = { name: string; values: string };
export type Combination = { label: string; optionValues: string[] };
const fold = (s: string) => s.trim().toLocaleLowerCase('en-US');

export function parseOptions(options: OptionInput[]): { names: string[]; values: string[][]; combinations: Combination[] } {
  const names = options.map(o => o.name.trim());
  const values = options.map(o => o.values.split(',').map(v => v.trim()).filter(Boolean));
  if (!names.length || names.length > 3 || names.some(n => !n || n.length > 40) ||
    new Set(names.map(fold)).size !== names.length ||
    values.some(v => !v.length || v.some(x => x.length > 30 || x.includes(' / ')) ||
      new Set(v.map(fold)).size !== v.length))
    throw Error('Enter up to three unique option names with unique values.');
  if (values.reduce((n, v) => n * v.length, 1) > 100) throw Error('Use at most 100 variant combinations.');
  let rows: string[][] = [[]];
  for (const v of values) rows = rows.flatMap(row => v.map(value => [...row, value]));
  return { names, values, combinations: rows.map(optionValues => ({ optionValues, label: optionValues.join(' / ') })) };
}

export function combinationKey(values: string[]) {
  return JSON.stringify(values.map(fold));
}
