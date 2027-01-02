import { parse } from '@findeg/catalog';
import { getAllBrands } from '@data/resources/queries';
import { getTranslations } from 'next-intl/server';
import { BrandsManager } from './BrandsManager';

interface BrandsContentProps {
  locale: string;
}

/**
 * BrandsContent - Handles data fetching and brand management.
 * Separated to allow streaming with Suspense.
 */
export async function BrandsContent({ locale }: BrandsContentProps) {
  const t = await getTranslations('Administration.Catalog.Brands');

  const brands = await getAllBrands(false, parse(locale));

  return (
    <>
      <div className="flex flex-col gap-1 px-1">
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
          {t('Title')}
        </h1>
        <p className="text-muted-foreground text-sm font-medium">{t('Subtitle')}</p>
      </div>

      <BrandsManager initialBrands={brands} />
    </>
  );
}
