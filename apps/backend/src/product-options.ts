import { CatalogError } from './catalog-error.js';

type OptionVariant = { label: string; optionValues?: string[] | undefined };
const fold = (s: string) => s.trim().toLocaleLowerCase('en-US');
export const optionLabel = (values: string[]) => values.join(' / ');
export function effectiveOptions(names: string[] = [], values: string[] = [], label: string) {
  return values.length ? values : names.length <= 1 ? [label] : [];
}
export function validateOptions(names: string[], variants: OptionVariant[]) {
  const invalid = (): never => { throw new CatalogError(422, 'INVALID_OPTIONS',
    'Use up to three unique option names and unique, complete variant combinations.'); };
  if (names.length > 3 || names.some(n => !n.trim() || n.length > 40) ||
    new Set(names.map(fold)).size !== names.length) invalid();
  if (!names.length) {
    if (variants.some(v => v.optionValues?.length)) invalid();
    return;
  }
  const seen = new Set<string>(), labels = new Set<string>();
  for (const v of variants) {
    const values = v.optionValues ?? [];
    if (values.length !== names.length || values.some(x => !x.trim() || x.length > 30 || x.includes(' / ')) ||
      optionLabel(values) !== v.label || v.label.length > 100) invalid();
    const key = JSON.stringify(values.map(fold)), label = fold(v.label);
    if (seen.has(key) || labels.has(label)) invalid();
    seen.add(key); labels.add(label);
  }
}
