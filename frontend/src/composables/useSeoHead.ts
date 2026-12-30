import { useHead } from '@unhead/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const SITE_URL = 'https://day-20.com'
const FAQ_COUNT = 5

/** Localized head tags. Tags that don't depend on the language live in index.html. */
export function useSeoHead() {
  const { t, locale } = useI18n()

  useHead(
    computed(() => {
      const isSpanish = locale.value === 'es'
      const url = isSpanish ? `${SITE_URL}/es/` : `${SITE_URL}/`
      const title = t('seo.title')
      const description = t('seo.description')

      const webApplication = {
        '@context': 'https://schema.org',
        '@type': 'WebApplication',
        name: 'Day20',
        url,
        description,
        applicationCategory: 'UtilitiesApplication',
        operatingSystem: 'Any',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        keywords:
          'D&D scheduler, DnD session planner, tabletop RPG scheduling, group availability, meeting scheduler',
        inLanguage: ['en', 'es'],
        audience: {
          '@type': 'Audience',
          audienceType: 'Tabletop RPG players, D&D groups, game masters',
        },
      }

      const faqPage = {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        inLanguage: locale.value,
        mainEntity: Array.from({ length: FAQ_COUNT }, (_, i) => ({
          '@type': 'Question',
          name: t(`home.faq${i + 1}q`),
          acceptedAnswer: { '@type': 'Answer', text: t(`home.faq${i + 1}a`) },
        })),
      }

      return {
        htmlAttrs: { lang: locale.value },
        title,
        link: [{ rel: 'canonical', href: url }],
        meta: [
          { name: 'description', content: description },
          { property: 'og:url', content: url },
          { property: 'og:title', content: title },
          { property: 'og:description', content: description },
          { property: 'og:locale', content: isSpanish ? 'es' : 'en' },
          { property: 'og:locale:alternate', content: isSpanish ? 'en' : 'es' },
          { name: 'twitter:title', content: title },
          { name: 'twitter:description', content: description },
        ],
        script: [
          {
            key: 'ld-app',
            type: 'application/ld+json',
            innerHTML: JSON.stringify(webApplication),
          },
          { key: 'ld-faq', type: 'application/ld+json', innerHTML: JSON.stringify(faqPage) },
        ],
      }
    }),
  )
}
