import { describe, it, expect, vi } from 'vitest'
import { shallowMount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'

const debouncedQuery = ref('')
const trackNotFound = vi.fn()

vi.mock('vue-router', () => ({ useRoute: () => ({ fullPath: '/' }) }))
vi.mock('@/analytics', async () => ({
  ...(await vi.importActual('@/analytics/events')),
  analytics: {
    trackGlobalSearchTokenNotFoundEvent: (...args: unknown[]) =>
      trackNotFound(...args),
  },
}))
// The real composable pulls in the router and the search store.
vi.mock('@/modules/global_search/composables/useGlobalSearch', () => ({
  useGlobalSearch: () => ({
    isOpen: ref(true),
    query: ref(''),
    debouncedQuery,
    stocks: ref([]),
    crypto: ref([]),
    isLoadingStocks: ref(false),
    isLoadingCrypto: ref(false),
    expanded: { stocks: false, crypto: false },
    toggleExpand: vi.fn(),
    selectAsset: vi.fn(),
    close: vi.fn(),
  }),
}))
// The real children pull in the wallet stores (and Ledger).
vi.mock('@/modules/global_search/components/GlobalSearchSection.vue', () => ({
  default: { template: '<div />' },
}))
vi.mock('@/modules/global_search/components/RecentlyViewedChips.vue', () => ({
  default: { template: '<div />' },
}))

import GlobalSearchPopover from '@/modules/global_search/components/GlobalSearchPopover.vue'
import { GlobalSearchEvent, SEARCH_VALUE_ADDRESS } from '@/analytics/events'

describe('GlobalSearchPopover not-found tracking (MEW-2769)', () => {
  it('keeps a searched address out of the event', async () => {
    shallowMount(GlobalSearchPopover, {
      global: {
        mocks: { $t: (k: string) => k },
        directives: { autoAnimate: {} },
      },
    })
    debouncedQuery.value = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
    await nextTick()
    expect(trackNotFound).toHaveBeenCalledExactlyOnceWith(
      GlobalSearchEvent.TOKEN_NOT_FOUND,
      { searchString: SEARCH_VALUE_ADDRESS },
    )
  })
})
