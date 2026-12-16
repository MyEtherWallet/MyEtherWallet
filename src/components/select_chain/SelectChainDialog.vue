<template>
  <!-- Dialog with chains list -->
  <AppModal
    v-if="isLoadedChains"
    v-model="openDialog"
    :title="$t('select_chain.title')"
    :class="['h-full sm:h-[654px]', MODAL_HEADER_CLASS]"
  >
    <div class="flex h-full flex-col">
      <div class="flex-none px-4 pt-1.5 pb-6 sm:px-6">
        <AppSearchbar v-model="searchInput" variant="default" />
      </div>

      <div
        class="mew-scrollbar flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-4 pb-6 sm:px-6"
      >
        <template v-if="searchResults.length || notSupportedChains.length">
          <div
            v-if="searchResults.length"
            role="list"
            class="flex flex-col gap-0.5"
          >
            <div
              v-for="chain in searchResults"
              :key="chain.name"
              role="listitem"
            >
              <AppCell
                data-testid="select-chain-row"
                inset
                :title="chain.nameLong"
                :right-accessory="
                  chain.name === selectedChain?.name
                    ? SELECTED_ACCESSORY
                    : undefined
                "
                :aria-current="
                  chain.name === selectedChain?.name ? 'true' : undefined
                "
                @click="setSelectedChain(chain)"
              >
                <template #avatar="{ size }">
                  <AppAvatar
                    type="network"
                    :size="size"
                    :url="chain.icon || null"
                    :chain="chain.icon ? chain.name : undefined"
                  />
                </template>
              </AppCell>
            </div>
          </div>

          <section
            v-if="notSupportedChains.length"
            data-testid="select-chain-incompatible"
            class="flex flex-col gap-2"
            :aria-label="$t('select_chain.incompatible_title')"
          >
            <AppTooltip :text="$t('select_chain.incompatible_tooltip')">
              <p class="text-text-base text-text-subtle">
                {{ $t('select_chain.incompatible_title') }}
              </p>
            </AppTooltip>
            <div role="list" class="flex flex-col gap-0.5">
              <div
                v-for="chain in notSupportedChains"
                :key="chain.name"
                role="listitem"
              >
                <AppCell
                  data-testid="select-chain-row"
                  inset
                  disabled
                  :title="chain.nameLong"
                >
                  <template #avatar="{ size }">
                    <AppAvatar
                      type="network"
                      :size="size"
                      :url="chain.icon || null"
                      :chain="chain.icon ? chain.name : undefined"
                    />
                  </template>
                </AppCell>
              </div>
            </div>
          </section>
        </template>

        <p
          v-else
          data-testid="select-chain-empty"
          class="py-10 text-center text-text-base text-text-subtle"
        >
          {{ $t('common.not_found.chains') }}
        </p>
      </div>
    </div>
  </AppModal>
</template>

<script setup lang="ts">
/**
 * @example
 *
 *   <select-chain-dialog
 *     v-model:chain="selectedChain"
 *     :has-all="true"
 *   />
 * @example: with all chains option
 *
 * import { ALL_CHAINS } from '@/components/select_chain/helpers'
 *
 * <select-chain-dialog
 *  v-model:chain="selectedChain"
 * :has-all="true"
 * />
 *
 */
import { ref, computed } from 'vue'
import { useChainsStore } from '@/stores/chainsStore'
import { useWalletStore } from '@/stores/walletStore'
import { storeToRefs } from 'pinia'
import { type Chain } from '@/mew_api/types'
import AppModal from '@/components/modal/AppModal.vue'
import AppSearchbar from '@/components/AppSearchbar.vue'
import AppTooltip from '@/components/tooltip/AppTooltip.vue'
import AppCell from '@/components/cell/AppCell.vue'
import AppAvatar from '@/components/avatar/AppAvatar.vue'
import type { CellRightAccessory } from '@/components/cell/cellSizes'
import { MODAL_HEADER_CLASS } from '@/components/token_selector/tokenSelector'
import { ALL_CHAINS } from './helpers'
import configs from '@/configs'

const SELECTED_ACCESSORY: CellRightAccessory = {
  kind: 'icon',
  icon: 'check-circle',
}

const prop = defineProps({
  selectedChain: {
    type: Object as () => Chain | null,
    default: null,
  },
  hasAll: {
    type: Boolean,
    default: false,
  },
  passedChains: {
    type: Array as () => Chain[],
    default: () => [],
  },
  filterBySelectedChainType: {
    type: Boolean,
    default: true,
  },
})

const chainsStore = useChainsStore()
const {
  chains,
  isLoaded: isLoadedChains,
  selectedChain: storeSelectedChain,
} = storeToRefs(chainsStore)

const walletStore = useWalletStore()
const { isWalletConnected, walletName } = storeToRefs(walletStore)

const emit = defineEmits<{
  (e: 'update:chain', chain: Chain): void
}>()

/**
 * @description Set the selected chain in component and store, closes the dialog if open
 * @param chain - The chain to set as selected
 * @returns void
 */
const setSelectedChain = (chain: Chain) => {
  emit('update:chain', chain)

  if (openDialog.value) {
    setOpenDialog(false)
  }
}
/** -------------------------------
 * Dialog
 -------------------------------*/
const openDialog = defineModel<boolean>('isOpen', { default: false })
const setOpenDialog = (value: boolean) => {
  openDialog.value = value
}

/** -------------------------------
 * Search
 -------------------------------*/
const searchInput = ref('')

// Helper to sort chains: popular first, then alphabetical
const sortChains = (chainList: Chain[]): Chain[] => {
  const popularSet = new Set(configs.POPULAR_CHAINS)
  const popular: Chain[] = []
  const rest: Chain[] = []

  chainList.forEach(chain => {
    if (popularSet.has(chain.name)) {
      popular.push(chain)
    } else {
      rest.push(chain)
    }
  })

  // Sort popular chains by their order in POPULAR_CHAINS
  popular.sort(
    (a, b) =>
      configs.POPULAR_CHAINS.indexOf(a.name) -
      configs.POPULAR_CHAINS.indexOf(b.name),
  )

  // Sort rest alphabetically by nameLong
  rest.sort((a, b) =>
    (a.nameLong || a.name).localeCompare(b.nameLong || b.name),
  )

  return [...popular, ...rest]
}

const searchResults = computed<Chain[]>(() => {
  const locChain =
    prop.passedChains.length > 0 ? prop.passedChains : chains.value
  const _chains = prop.hasAll ? [ALL_CHAINS.value, ...locChain] : locChain

  let chainsToSearch: Chain[] = []

  if (
    prop.filterBySelectedChainType &&
    isWalletConnected.value &&
    walletName.value !== 'Enkrypt'
  ) {
    // Always filter by the selected chain's type
    const currentChainType =
      prop.selectedChain?.type ?? storeSelectedChain.value?.type
    chainsToSearch = currentChainType
      ? _chains.filter(
          chain =>
            chain.type === currentChainType ||
            // Keep the "All networks" option regardless of the current chain
            // type so has-all callers never lose it (its type is EVM).
            (prop.hasAll && chain.name === ALL_CHAINS.value.name),
        )
      : _chains
  } else {
    chainsToSearch = _chains
  }

  if (!searchInput.value || searchInput.value === '') {
    const sortedChains = sortChains(chainsToSearch)
    const ordered = prop.selectedChain
      ? // Put selected chain first, then sorted chains (removing duplicate)
        [
          prop.selectedChain,
          ...sortedChains.filter(c => c.name !== prop.selectedChain?.name),
        ]
      : sortedChains
    // Pin the "All networks" option to the top when the caller opts in
    // (has-all), so it stays first regardless of the current selection/sort.
    if (prop.hasAll) {
      const allName = ALL_CHAINS.value.name
      const all = ordered.find(c => c.name === allName)
      if (all) return [all, ...ordered.filter(c => c.name !== allName)]
    }
    return ordered
  }
  const beginsWith = chainsToSearch.filter(chain => {
    return chain.nameLong
      .toLowerCase()
      .startsWith(searchInput.value.toLowerCase())
  })
  const other = chainsToSearch.filter(chain => {
    return chain.nameLong
      .toLowerCase()
      .includes(searchInput.value.toLowerCase())
  })
  const unique = new Set([...beginsWith, ...other])
  return [...unique]
})

const notSupportedChains = computed<Chain[]>(() => {
  if (
    prop.filterBySelectedChainType &&
    isWalletConnected.value &&
    walletName.value !== 'Enkrypt'
  ) {
    const locChain =
      prop.passedChains.length > 0 ? prop.passedChains : chains.value
    const _chains = prop.hasAll ? [ALL_CHAINS.value, ...locChain] : locChain
    const currentChainType =
      prop.selectedChain?.type ?? storeSelectedChain.value?.type

    const _otherChains = currentChainType
      ? _chains.filter(
          chain =>
            chain.type !== currentChainType &&
            // "All networks" stays in the compatible list (see searchResults),
            // so never surface it under the incompatible section.
            !(prop.hasAll && chain.name === ALL_CHAINS.value.name),
        )
      : []

    if (!searchInput.value || searchInput.value === '') {
      return sortChains(_otherChains)
    }
    const beginsWith = _otherChains.filter(chain => {
      return chain.nameLong
        .toLowerCase()
        .startsWith(searchInput.value.toLowerCase())
    })
    const other = _otherChains.filter(chain => {
      return chain.nameLong
        .toLowerCase()
        .includes(searchInput.value.toLowerCase())
    })
    const unique = new Set([...beginsWith, ...other])
    return [...unique]
  }
  return []
})
</script>
