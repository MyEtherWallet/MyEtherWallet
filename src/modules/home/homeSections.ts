import { defineAsyncComponent, type Component } from 'vue'
import configs from '@/configs'

export type HomeSectionVisibility = 'always' | 'connected' | 'unconnected'

export interface HomeSection {
  id: string
  component: Component
  visibleWhen: HomeSectionVisibility
  // Optional: headerless sections (e.g. the Hero) omit these and render no
  // title/subtitle header.
  titleKey?: string
  subtitleKey?: string
  // Optional switch: the section, header included, is left out while this
  // returns false.
  isOn?: () => boolean
}

export const homeSections: HomeSection[] = [
  {
    // Placeholder until the Hero design (MEW-2094) is handed off. Headerless.
    id: 'hero',
    component: defineAsyncComponent(() => import('./sections/HomeHero.vue')),
    visibleWhen: 'always',
  },
  {
    id: 'offers',
    component: defineAsyncComponent(() => import('./sections/HomeOffers.vue')),
    visibleWhen: 'always',
    titleKey: 'homePage.offers.title',
    subtitleKey: 'homePage.offers.subtitle',
    // Two of its three offers promote the rewards programs. With both of them
    // off in configs, by the program's switch or the card's own, the section
    // goes, rather than show one card.
    isOn: () =>
      (configs.MEW_REWARDS_API_ENABLED && configs.HOME_TRADE_OFFER_ENABLED) ||
      (configs.RWA_REWARDS_API_ENABLED && configs.HOME_HOLD_OFFER_ENABLED),
  },
  {
    id: 'listings',
    component: defineAsyncComponent(
      () => import('./sections/HomeNewListings.vue'),
    ),
    visibleWhen: 'always',
    titleKey: 'homePage.listings.title',
    subtitleKey: 'homePage.listings.subtitle',
  },
  {
    id: 'sectors',
    component: defineAsyncComponent(
      () => import('./sections/HomeIndustrySectors.vue'),
    ),
    visibleWhen: 'always',
    titleKey: 'homePage.sectors.title',
    subtitleKey: 'homePage.sectors.subtitle',
  },
  {
    id: 'news',
    component: defineAsyncComponent(
      () => import('./sections/HomeMarketNews.vue'),
    ),
    visibleWhen: 'always',
    titleKey: 'homePage.news.title',
    subtitleKey: 'homePage.news.subtitle',
  },
]
