import { computed } from 'vue'
import { useWindowSize } from '@vueuse/core'
import { tableSizeFor } from '@/components/table/types'

/**
 * Portfolio's tables switch at the viewport breakpoints its Figma frames use
 * (M from 768, L from 1280), not at the card width AppTableWrapper measures.
 */
export const usePortfolioTableSize = () => {
  const { width } = useWindowSize()
  return computed(() => tableSizeFor(width.value))
}
