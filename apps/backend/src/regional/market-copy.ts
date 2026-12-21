import { z } from 'zod';

export const marketLocales = {
  US: 'en-US', IN: 'en-IN', GB: 'en-GB', CA: 'en-CA', AU: 'en-AU', NZ: 'en-NZ',
  SG: 'en-SG', AE: 'en-AE', ZA: 'en-ZA', IE: 'en-IE', DE: 'de-DE', FR: 'fr-FR',
  ES: 'es-ES', IT: 'it-IT', JP: 'ja-JP', BR: 'pt-BR', MX: 'es-MX', NL: 'nl-NL',
} as const;
export const marketRegion = z.enum(['US', 'IN', 'GB', 'CA', 'AU', 'NZ', 'SG', 'AE', 'ZA', 'IE',
  'DE', 'FR', 'ES', 'IT', 'JP', 'BR', 'MX', 'NL']);
export type MarketRegion = z.infer<typeof marketRegion>;
export const marketLocale = (region: MarketRegion) => marketLocales[region];
export const supportsMarketRules = (region: MarketRegion) => marketLocale(region).startsWith('en-');

// Editorial terminology for English-language catalogs. These are not search-volume rankings.
const american = [['mobile phone', 'cell phone'], ['mobile phones', 'cell phones'], ['trousers', 'pants'],
    ['colour', 'color'], ['colours', 'colors'], ['grey', 'gray'], ['litres', 'liters'], ['litre', 'liter']],
  british = [['cell phone', 'mobile phone'], ['cell phones', 'mobile phones'], ['pants', 'trousers'],
    ['color', 'colour'], ['colors', 'colours'], ['gray', 'grey'], ['liters', 'litres'], ['liter', 'litre']];
const canadian = [...american.slice(0, 3), ...british.slice(3)];
function matchCase(original: string, replacement: string) {
  if (original === original.toUpperCase()) return replacement.toUpperCase();
  if (original[0] === original[0]?.toUpperCase()) return replacement[0]!.toUpperCase() + replacement.slice(1);
  return replacement;
}
export function generateMarketCopy(source: { title: string; description: string }, region: MarketRegion) {
  if (!supportsMarketRules(region)) throw Error('This market requires AI generation or merchant-written copy.');
  const used = new Set<string>();
  function localize(value: string) {
    let result = value;
    for (const [from, to] of (region === 'US' ? american : region === 'CA' ? canadian : british)) {
      if (!from || !to) continue;
      const pattern = new RegExp('\\b' + from + '\\b', 'gi');
      result = result.replace(pattern, original => { used.add(to); return matchCase(original, to); });
    }
    return result;
  }
  const title = localize(source.title).slice(0, 200);
  const description = (source.description.trim() ? localize(source.description) : title).slice(0, 10000);
  return { title, description, keywords: [...used] };
}
