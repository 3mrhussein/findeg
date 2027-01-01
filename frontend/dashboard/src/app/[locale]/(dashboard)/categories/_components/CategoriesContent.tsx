import { parse } from '@findeg/catalog';
import { getCategories } from '@data/categories/queries';
import { getTranslations } from 'next-intl/server';
import { CategoryTree } from './CategoryTree';

interface CategoriesContentProps {
  locale: string;
}

/**
 * CategoriesContent - Handles data fetching and tree rendering.
 * Separated to allow streaming with Suspense.
 */
export async function CategoriesContent({ locale }: CategoriesContentProps) {
  const t = await getTranslations('Administration.Catalog.Categories');
  const resolvedLocale = parse(locale);

  const categories = await getCategories(resolvedLocale);

  return (
    <>
      <div className="flex flex-col gap-1 px-1">
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
          {t('Title')}
        </h1>
        <p className="text-muted-foreground text-sm font-medium">{t('Subtitle')}</p>
      </div>

      <CategoryTree categories={categories} />
    </>
  );
}
