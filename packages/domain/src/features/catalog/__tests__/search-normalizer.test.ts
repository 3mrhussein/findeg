import { describe, expect, it } from 'vitest';
import { normalizeSearchText, tokenizeSearchQuery } from '../../../index';

interface SearchFixture {
  id: string;
  category: string;
  query: string;
  productText: string;
  expectedNormalizedQuery: string;
}

const SEARCH_FIXTURES_646: readonly SearchFixture[] = [
  {
    id: 'A1',
    category: 'alef',
    query: 'اقلام',
    productText: 'أقلام رصاص HB',
    expectedNormalizedQuery: 'اقلام',
  },
  {
    id: 'A2',
    category: 'alef',
    query: 'أقلام',
    productText: 'اقلام تلوين 12',
    expectedNormalizedQuery: 'اقلام',
  },
  {
    id: 'A3',
    category: 'alef',
    query: 'إسفنج',
    productText: 'اسفنج تنظيف',
    expectedNormalizedQuery: 'اسفنج',
  },
  {
    id: 'A4',
    category: 'alef',
    query: 'أدوات',
    productText: 'ادوات مكتبية',
    expectedNormalizedQuery: 'ادوات',
  },
  {
    id: 'A5',
    category: 'alef',
    query: 'أوراق',
    productText: 'اوراق A4',
    expectedNormalizedQuery: 'اوراق',
  },
  {
    id: 'A6',
    category: 'alef, article edge',
    query: 'آلة',
    productText: 'آلة حاسبة علمية',
    expectedNormalizedQuery: 'اله',
  },
  {
    id: 'T1',
    category: 'ta marbuta',
    query: 'مسطره',
    productText: 'مسطرة 30 سم',
    expectedNormalizedQuery: 'مسطره',
  },
  {
    id: 'T2',
    category: 'ta marbuta',
    query: 'مفكرة',
    productText: 'مفكره A5',
    expectedNormalizedQuery: 'مفكره',
  },
  {
    id: 'T3',
    category: 'ta marbuta',
    query: 'حقيبه',
    productText: 'حقيبة مدرسية',
    expectedNormalizedQuery: 'حقيبه',
  },
  {
    id: 'T4',
    category: 'ta marbuta',
    query: 'ورقه',
    productText: 'ورقة تصوير A4',
    expectedNormalizedQuery: 'ورقه',
  },
  {
    id: 'T5',
    category: 'ta marbuta',
    query: 'كراسه',
    productText: 'كراسة رسم',
    expectedNormalizedQuery: 'كراسه',
  },
  {
    id: 'Y1',
    category: 'ya / alef maksura',
    query: 'مدرسى',
    productText: 'قلم مدرسي',
    expectedNormalizedQuery: 'مدرسي',
  },
  {
    id: 'Y2',
    category: 'ya / alef maksura',
    query: 'ملونى',
    productText: 'أقلام ملوني',
    expectedNormalizedQuery: 'ملوني',
  },
  {
    id: 'Y3',
    category: 'hamza on ya',
    query: 'ميزر',
    productText: 'مئزر مدرسي',
    expectedNormalizedQuery: 'ميزر',
  },
  {
    id: 'Y4',
    category: 'hamza on waw',
    query: 'موشر',
    productText: 'مؤشر ليزر',
    expectedNormalizedQuery: 'موشر',
  },
  {
    id: 'D1',
    category: 'diacritics',
    query: 'قَلَم',
    productText: 'قلم أزرق',
    expectedNormalizedQuery: 'قلم',
  },
  {
    id: 'D2',
    category: 'diacritics',
    query: 'قلم',
    productText: 'قَلَم رصاص',
    expectedNormalizedQuery: 'قلم',
  },
  {
    id: 'D3',
    category: 'diacritics',
    query: 'كِتَاب',
    productText: 'كتاب تمارين',
    expectedNormalizedQuery: 'كتاب',
  },
  {
    id: 'D4',
    category: 'diacritics, shadda',
    query: 'مُلَوَّن',
    productText: 'قلم ملون',
    expectedNormalizedQuery: 'ملون',
  },
  {
    id: 'D5',
    category: 'tatweel',
    query: 'مـسطرة',
    productText: 'مسطرة 30 سم',
    expectedNormalizedQuery: 'مسطره',
  },
  {
    id: 'N1',
    category: 'Arabic-Indic digits',
    query: '٣٠ سم',
    productText: 'مسطرة 30 سم',
    expectedNormalizedQuery: '30 سم',
  },
  {
    id: 'N2',
    category: 'Arabic-Indic digits',
    query: '30 سم',
    productText: 'مسطرة ٣٠ سم',
    expectedNormalizedQuery: '30 سم',
  },
  {
    id: 'N3',
    category: 'Arabic-Indic digits',
    query: '2026',
    productText: 'دفتر ٢٠٢٦',
    expectedNormalizedQuery: '2026',
  },
  {
    id: 'N4',
    category: 'Extended Arabic-Indic',
    query: '۳۰',
    productText: 'مسطرة 30 سم',
    expectedNormalizedQuery: '30',
  },
  {
    id: 'N5',
    category: 'mixed digits',
    query: 'A4-٥٠',
    productText: 'ورق a4-50',
    expectedNormalizedQuery: 'a4-50',
  },
  {
    id: 'M1',
    category: 'mixed script',
    query: 'قلم pilot',
    productText: 'قلم Pilot G2',
    expectedNormalizedQuery: 'قلم pilot',
  },
  {
    id: 'M2',
    category: 'mixed script, word order',
    query: 'pilot قلم',
    productText: 'قلم Pilot G2',
    expectedNormalizedQuery: 'pilot قلم',
  },
  {
    id: 'M3',
    category: 'mixed script, case',
    query: 'PILOT',
    productText: 'pilot g2 قلم',
    expectedNormalizedQuery: 'pilot',
  },
  {
    id: 'M4',
    category: 'mixed script, SKU-like',
    query: 'ورق A4',
    productText: 'ورق A4 طباعة',
    expectedNormalizedQuery: 'ورق a4',
  },
  {
    id: 'M5',
    category: 'article edge',
    query: 'الة حاسبة',
    productText: 'آلة حاسبة علمية',
    expectedNormalizedQuery: 'اله حاسبه',
  },
];

describe('Arabic/English 7-rule search normalizer (#646)', () => {
  it('rule 1: applies Unicode NFKC and Latin lowercase', () => {
    expect(normalizeSearchText('Ａ４ ＰＥＮ ﬁ')).toBe('a4 pen fi');
    expect(normalizeSearchText('Pilot G2')).toBe('pilot g2');
  });

  it('rule 2: removes tashkeel U+064B-U+065F and U+0670', () => {
    expect(normalizeSearchText('قَلَمٌ رَصَاصٌ كِتٰاب')).toBe('قلم رصاص كتاب');
    expect(normalizeSearchText('مُلَوَّن')).toBe('ملون');
  });

  it('rule 3: removes tatweel U+0640', () => {
    expect(normalizeSearchText('مـسطرة طـويـــلة')).toBe('مسطره طويله');
  });

  it('rule 4: maps Arabic-Indic and Extended Arabic-Indic digits to ASCII 0-9', () => {
    expect(normalizeSearchText('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789');
    expect(normalizeSearchText('۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789');
    expect(normalizeSearchText('A4-٥٠-۶۰')).toBe('a4-50-60');
  });

  it('rule 5: maps alef variants, alef maksura, ta marbuta, and hamza carriers', () => {
    expect(normalizeSearchText('آ أ إ ٱ ى ة ؤ ئ')).toBe('ا ا ا ا ي ه و ي');
  });

  it('rule 6: strips leading ال only when at least 3 characters remain', () => {
    expect(normalizeSearchText('آلة')).toBe('اله');
    expect(normalizeSearchText('الة')).toBe('اله');
    expect(normalizeSearchText('ال')).toBe('ال');
    expect(normalizeSearchText('الف')).toBe('الف');
    expect(normalizeSearchText('الله')).toBe('الله');
    expect(normalizeSearchText('القلم')).toBe('قلم');
    expect(normalizeSearchText('المسطرة')).toBe('مسطره');
    expect(normalizeSearchText('الوان')).toBe('وان');
    expect(normalizeSearchText('الالة الحاسبة')).toBe('اله حاسبه');
  });

  it('rule 7: collapses whitespace, trims, drops empties, and deduplicates tokens preserving order', () => {
    expect(normalizeSearchText('  قلم\t\n  Pilot   قلم  ')).toBe('قلم pilot قلم');
    expect(tokenizeSearchQuery('  PILOT\t قلم   pilot  القلم  ')).toEqual(['pilot', 'قلم']);
    expect(tokenizeSearchQuery('   \t\n  ')).toEqual([]);
    expect(normalizeSearchText('')).toBe('');
  });

  it('normalizes and token-AND matches all 30 fixtures from #646', () => {
    for (const fixture of SEARCH_FIXTURES_646) {
      const normalizedQuery = normalizeSearchText(fixture.query);
      expect(normalizedQuery, fixture.id).toBe(fixture.expectedNormalizedQuery);

      const normalizedProduct = normalizeSearchText(fixture.productText);
      const tokens = tokenizeSearchQuery(fixture.query);
      expect(tokens.length, fixture.id).toBeGreaterThan(0);
      for (const token of tokens) {
        expect(
          normalizedProduct.includes(token),
          `${fixture.id}: token "${token}" in "${normalizedProduct}"`,
        ).toBe(true);
      }
    }
  });

  it('prevents over-matching for short article-edge words like آلة', () => {
    const queryTokens = tokenizeSearchQuery('آلة');
    expect(queryTokens).toEqual(['اله']);
    for (const unrelated of ['مفكرة A5', 'مسطرة 30 سم', 'قلم أزرق', 'كراسة رسم']) {
      const normalizedProduct = normalizeSearchText(unrelated);
      expect(
        queryTokens.every((t) => normalizedProduct.includes(t)),
        unrelated,
      ).toBe(false);
    }
  });
});
