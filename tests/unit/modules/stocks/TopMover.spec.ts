import { describe, it, expect, vi } from 'vitest'
import { shallowMount, RouterLinkStub } from '@vue/test-utils'

vi.mock('@/composables/useCurrency', () => ({
  useCurrency: () => ({ formatFiat: () => ({ display: '$1.00' }) }),
}))

import TopMover from '@/modules/stocks/components/TopMover.vue'
import type { StockTopMoverItem } from '@/mew_api/types'

describe('TopMover', () => {
  it('uses the shared row hover so the card greys out like Newly Added', () => {
    const stock = {
      primaryMarket: { symbol: 'AAPLon', price: '1' },
      stockAlias: 'Apple',
    } as unknown as StockTopMoverItem
    const wrapper = shallowMount(TopMover, {
      props: { stock },
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    expect(wrapper.classes()).toContain('hoverBGWhite')
  })
})
