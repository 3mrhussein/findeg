import { LOCALES, type Locale } from '@findeg/domain';
import type { Metadata } from 'next';

const SEO_DESCRIPTION_MAX_LENGTH = 160;

/**
 * Builds canonical and `hreflang` alternate links across all supported locales for a route path.
 */
export function buildLocaleAlternates(locale: Locale, path = '/'): Metadata['alternates'] {
  const normalizedPath = path === '/' ? '' : path.startsWith('/') ? path : `/${path}`;
  const languages = Object.fromEntries(
    LOCALES.map((candidate) => [candidate, `/${candidate}${normalizedPath}`]),
  );

  return {
    canonical: `/${locale}${normalizedPath}`,
    languages,
  };
}

interface BuildPageMetadataParams {
  title: string;
  description: string;
  keywords?: string[];
  robots?: Metadata['robots'];
  alternates?: Metadata['alternates'];
}

/**
 * Creates route-level metadata with a shared structure for public storefront pages.
 */
export function buildPageMetadata({
  title,
  description,
  keywords,
  robots,
  alternates,
}: BuildPageMetadataParams): Metadata {
  return {
    title,
    description: toMetaDescription(description),
    keywords,
    robots,
    alternates,
    openGraph: {
      title,
      description: toMetaDescription(description),
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description: toMetaDescription(description),
    },
  };
}

/**
 * Keeps metadata descriptions concise for search snippets.
 */
function toMetaDescription(value: string): string {
  if (value.length <= SEO_DESCRIPTION_MAX_LENGTH) {
    return value;
  }

  return `${value.slice(0, SEO_DESCRIPTION_MAX_LENGTH - 1)}...`;
}
