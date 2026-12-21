import { describe, expect, it } from 'vitest';
import { parseOptions, combinationKey } from '../apps/frontend/src/lib/variant-options.js';
import { effectiveOptions, validateOptions } from '../apps/backend/src/product-options.js';

describe('product options', () => {
  it('generates all size and color combinations in order', () => {
    const result = parseOptions([{ name: 'Size', values: 'S, M, L' }, { name: 'Color', values: 'Red, Black' }]);
    expect(result.names).toEqual(['Size', 'Color']);
    expect(result.combinations.map(v => v.label)).toEqual(['S / Red', 'S / Black', 'M / Red', 'M / Black', 'L / Red', 'L / Black']);
    expect(() => validateOptions(result.names, result.combinations)).not.toThrow();
    expect(combinationKey([' s ', 'RED'])).toBe(combinationKey(['S', 'Red']));
  });
  it('rejects duplicate names, values, incomplete combinations and excessive combinations', () => {
    expect(() => parseOptions([{ name: 'Size', values: 'S, s' }])).toThrow();
    expect(() => parseOptions([{ name: 'Size', values: 'S' }, { name: 'size', values: 'M' }])).toThrow();
    expect(() => parseOptions([{ name: 'Size', values: Array.from({ length: 101 }, (_, i) => String(i)).join(',') }])).toThrow();
    expect(() => validateOptions(['Size', 'Color'], [{ label: 'S', optionValues: ['S'] }])).toThrow();
    expect(() => validateOptions(['Size'], [{ label: 'S', optionValues: ['S'] }, { label: 's', optionValues: ['s'] }])).toThrow();
  });
  it('keeps older single-label products readable', () => {
    expect(effectiveOptions([], [], 'Small')).toEqual(['Small']);
    expect(effectiveOptions(['Size', 'Color'], [], 'Small')).toEqual([]);
    expect(() => validateOptions([], [{ label: 'Small' }])).not.toThrow();
  });
});
