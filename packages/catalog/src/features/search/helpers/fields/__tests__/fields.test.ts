import { describe, expect, it } from 'vitest';
import { buildProductSearchFields, escapeLikePattern } from '../index';

describe('search fields helper', () => {
  it('escapes LIKE wildcard and backslash literals safely', () => {
    expect(escapeLikePattern('100%_cotton\\a')).toBe('100\\%\\_cotton\\\\a');
    expect(escapeLikePattern('pilot g2')).toBe('pilot g2');
  });

  it('builds deduplicated normalized searchName and comprehensive searchText', () => {
    const fields = buildProductSearchFields({
      localizedName: { en: 'Pilot G2 Pen', ar: 'قَلَم Pilot G2' },
      localizedDescription: { en: 'Smooth gel ink', ar: 'حبر جل ناعم' },
      localizedLongDescription: { en: 'Ideal for office', ar: 'مناسب للمكتب' },
      skus: ['PILOT-G2-BLUE', 'PILOT-G2-BLACK'],
      brandName: { en: 'Pilot', ar: 'بايلوت' },
      categoryName: { en: 'Pens', ar: 'الأقلام' },
      variantLabels: [{ en: 'Blue 0.7mm', ar: 'أزرق ٠.٧ مم' }, null],
    });

    expect(fields.searchName).toBe('pilot g2 pen | قلم pilot g2');
    expect(fields.searchText).toBe(
      'pilot g2 pen قلم pilot g2 smooth gel ink حبر جل ناعم ideal for office مناسب للمكتب pilot-g2-blue pilot-g2-black pilot بايلوت pens اقلام blue 0.7mm ازرق 0.7 مم',
    );
  });

  it('omits separator when EN and AR names normalize identically', () => {
    const fields = buildProductSearchFields({
      localizedName: { en: 'Zephyrkey', ar: 'zephyrkey' },
    });

    expect(fields.searchName).toBe('zephyrkey');
    expect(fields.searchText).toBe('zephyrkey');
  });

  it('handles missing or blank optional fields cleanly', () => {
    const fields = buildProductSearchFields({
      localizedName: { en: '   ', ar: 'آلة حاسبة' },
      skus: [null, undefined, '  '],
    });

    expect(fields.searchName).toBe('اله حاسبه');
    expect(fields.searchText).toBe('اله حاسبه');
  });
});
