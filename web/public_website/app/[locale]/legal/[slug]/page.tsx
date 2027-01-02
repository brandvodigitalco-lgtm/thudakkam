import { isLocale, localePath, translate } from "@thudakkam/shared/i18n";
import { publicGet } from "@thudakkam/shared/server/session";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { languageAlternates } from "@/components/seo";
import { SiteChrome } from "@/components/site-chrome";

interface CMSPage {
  slug: string;
  locale: string;
  title: string;
  body: string;
  version: number;
  published_at: string;
}

type Params = Promise<{ locale: string; slug: string }>;

async function load(locale: string, slug: string) {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  return publicGet<CMSPage>(`cms/pages/${slug}/`, locale);
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale, slug } = await params;
  const page = await load(locale, slug);
  return { title: page?.title ?? slug, alternates: isLocale(locale) ? languageAlternates(locale, `/legal/${slug}`) : undefined };
}

/** Help and legal pages are published by support admins through the CMS (plain text). */
export default async function LegalPage({ params }: { params: Params }) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  const page = await load(locale, slug);
  return (
    <SiteChrome locale={locale}>
      <article className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
        <a href={localePath(locale)} className="inline-flex min-h-touch items-center text-sm font-semibold text-maroon-900">
          ← {translate(locale, "public.backHome")}
        </a>
        {page ? (
          <>
            <h1 className="th-display mt-4 text-3xl font-bold text-maroon-900 sm:text-4xl [&:lang(ml)]:text-[1.75rem]">{page.title}</h1>
            <p className="mt-2 text-sm text-muted" lang={page.locale}>
              v{page.version} · {new Date(page.published_at).toLocaleDateString(locale === "ml" ? "ml-IN" : "en-IN")}
            </p>
            <div className="mt-8 max-w-prose space-y-4 whitespace-pre-line text-[1.0625rem] leading-relaxed text-fg/85" lang={page.locale}>
              {page.body}
            </div>
          </>
        ) : (
          <p className="mt-6 rounded-2xl border border-dashed border-maroon-900/20 bg-white p-8 text-center text-muted">{translate(locale, "public.pageUnavailable")}</p>
        )}
      </article>
    </SiteChrome>
  );
}
