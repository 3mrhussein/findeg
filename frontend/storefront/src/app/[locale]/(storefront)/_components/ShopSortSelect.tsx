'use client';

import { useTranslations } from 'next-intl';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@findeg/ui';
import { useRouter, usePathname } from '@i18n/navigation';
import { useSearchParams } from 'next/navigation';

function normalizeSortValue(raw: string | null, isSearch: boolean): string {
  switch (raw) {
    case 'price_asc':
    case 'price-asc':
    case 'price-low-high':
      return 'price-asc';
    case 'price_desc':
    case 'price-desc':
    case 'price-high-low':
      return 'price-desc';
    case 'newest':
      return 'newest';
    case 'relevance':
      return isSearch ? 'relevance' : 'newest';
    default:
      return isSearch ? 'relevance' : 'newest';
  }
}

export function ShopSortSelect() {
  const t = useTranslations('Pages.Shop');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const isSearch = Boolean(searchParams.get('q')?.trim());
  const currentValue = normalizeSortValue(searchParams.get('sort'), isSearch);

  const handleSortChange = (value: string) => {
    const params = new URLSearchParams(searchParams);
    params.set('sort', value);
    params.delete('page');
    router.push(`${pathname}?${params.toString()}`);
  };

  return (
    <div className="flex items-center gap-3">
      <span className="text-sm font-bold text-slate-900 dark:text-white">{t('SortBy')}</span>
      <Select value={currentValue} onValueChange={handleSortChange}>
        <SelectTrigger className="w-[180px] rounded-full border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 h-10 px-4 text-sm font-medium">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="rounded-xl border-slate-200 dark:border-slate-800">
          {isSearch && <SelectItem value="relevance">{t('SortRelevance')}</SelectItem>}
          <SelectItem value="newest">{t('SortNewest')}</SelectItem>
          <SelectItem value="price-asc">{t('SortPriceAsc')}</SelectItem>
          <SelectItem value="price-desc">{t('SortPriceDesc')}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}
