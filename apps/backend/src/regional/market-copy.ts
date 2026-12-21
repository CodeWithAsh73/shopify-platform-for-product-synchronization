import { z } from 'zod';

export const marketRegion = z.enum(['US', 'IN']);
export type MarketRegion = z.infer<typeof marketRegion>;
export const marketLocale = (region: MarketRegion) => region === 'US' ? 'en-US' : 'en-IN';

// Editorial terminology for English-language catalogs. These are not search-volume rankings.
const terms: Record<MarketRegion, readonly (readonly [string, string])[]> = {
  US: [['mobile phone', 'cell phone'], ['mobile phones', 'cell phones'], ['trousers', 'pants'],
    ['colour', 'color'], ['colours', 'colors'], ['grey', 'gray'], ['litres', 'liters'], ['litre', 'liter']],
  IN: [['cell phone', 'mobile phone'], ['cell phones', 'mobile phones'], ['pants', 'trousers'],
    ['color', 'colour'], ['colors', 'colours'], ['gray', 'grey'], ['liters', 'litres'], ['liter', 'litre']],
};
function matchCase(original: string, replacement: string) {
  if (original === original.toUpperCase()) return replacement.toUpperCase();
  if (original[0] === original[0]?.toUpperCase()) return replacement[0]!.toUpperCase() + replacement.slice(1);
  return replacement;
}
export function generateMarketCopy(source: { title: string; description: string }, region: MarketRegion) {
  const used = new Set<string>();
  function localize(value: string) {
    let result = value;
    for (const [from, to] of terms[region]) {
      const pattern = new RegExp('\\b' + from + '\\b', 'gi');
      result = result.replace(pattern, original => { used.add(to); return matchCase(original, to); });
    }
    return result;
  }
  const title = localize(source.title).slice(0, 200);
  const description = (source.description.trim() ? localize(source.description) : title).slice(0, 10000);
  return { title, description, keywords: [...used] };
}
