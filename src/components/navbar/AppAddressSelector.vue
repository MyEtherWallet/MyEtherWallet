<template>
  <button
    type="button"
    data-testid="address-selector"
    :aria-expanded="open"
    :aria-label="namedByEmail ? undefined : ariaLabel"
    :aria-labelledby="namedByEmail ? `${emailId} ${stateId}` : undefined"
    class="inline-flex h-10 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-full border border-border-default bg-background-alternative pl-2 pr-2.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-border-focus"
    :class="{ 'hover:bg-background-default': !open }"
  >
    <template v-if="address">
      <AppAvatar
        type="account"
        size="s"
        :address="address"
        :badge-bottom="!!networkIcon"
        class="shrink-0"
      >
        <template #badge>
          <AppAvatarBadge type="network">
            <img
              :src="networkIcon ?? ''"
              alt=""
              class="size-full object-contain"
            />
          </AppAvatarBadge>
        </template>
      </AppAvatar>

      <!-- Below 450 only the avatar, network and chevron fit the navbar -->
      <!-- A Google / email account shows its email alone (Figma Onboarding
           2008:213274). `data-private` keeps the text out of session replay,
           which records attributes regardless: so no title and no aria-label
           with the email. The button is named by pointing at this element.
           The width cap keeps a long email from stretching the navbar: 200px,
           and below a 560 viewport what the bar has left, which is the
           viewport less the 360px (22.5rem) of everything else in it: the
           paddings, menu button, logo, search, bell, settings and this
           pill's avatar and chevron. Wider there and the pill covers the
           logo. The email is cut with an ellipsis. -->
      <template v-if="email">
        <span
          :id="emailId"
          data-test="address-selector-email"
          data-private
          class="max-w-[min(12.5rem,calc(100vw_-_22.5rem))] truncate text-label-sm leading-3.5 text-text-default max-[450px]:hidden"
        >
          {{ email }}
        </span>
        <span :id="stateId" class="sr-only">{{ connectionLabel }}</span>
      </template>
      <span
        v-else
        data-test="address-selector-text"
        class="flex flex-col items-start gap-0.5 max-[450px]:hidden"
      >
        <span
          v-if="loading"
          data-test="address-selector-loading"
          class="my-0.5 inline-block h-3 w-12 animate-pulse rounded bg-background-default-hover"
        />
        <span v-else class="text-label-sm leading-3.5 text-text-default">
          {{ balance }}
        </span>
        <span class="flex items-center gap-1">
          <!-- 10/12 per Figma; the type scale has no 10px style. -->
          <span
            data-test="address-selector-label"
            class="text-[10px] leading-3 text-text-subtle"
            :title="isLabelTruncated ? accountLabel : undefined"
          >
            {{ visibleLabel }}
          </span>
          <AccountConnectedDot
            v-if="connected"
            data-test="address-selector-connected"
          />
          <!-- 12px is below the icon scale (min xxs 16), hence size-3!. -->
          <AppIcon
            v-else
            name="eye"
            variant="filled"
            size="xxs"
            class="size-3! shrink-0 text-icon-default"
          />
        </span>
      </span>
    </template>

    <template v-else>
      <img
        v-if="networkIcon"
        :src="networkIcon"
        alt=""
        class="size-6 shrink-0 rounded-full object-contain"
      />
      <!-- Below 450 the network icon stands in for the label; without one the
           label stays, or the pill would be a bare chevron. -->
      <span
        data-test="address-selector-no-address"
        class="text-label-sm text-text-subtle"
        :class="{ 'max-[450px]:hidden': networkIcon }"
      >
        {{ t('multi_address.no_address_pill') }}
      </span>
    </template>

    <!-- starting:rotate-0 animates the flip on a selector that mounts open
         (the manage-accounts trigger clone); it's a no-op when closed. -->
    <AppIcon
      name="chevron-down"
      variant="filled"
      size="s"
      class="shrink-0 text-icon-default transition-transform starting:rotate-0"
      :class="{ 'rotate-180': open }"
    />
  </button>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import AppAvatar from '@/components/avatar/AppAvatar.vue'
import AppAvatarBadge from '@/components/avatar/AppAvatarBadge.vue'
import AppIcon from '@/components/icon/AppIcon.vue'
import AccountConnectedDot from '@/components/core_layouts/wallet/AccountConnectedDot.vue'
import { truncateAddress } from '@/utils/filters'

/**
 * Address selector (design library, Figma 892:2786). The Navbar pill for the
 * active account: account avatar with the network badge, balance, name (or the
 * truncated address) with a connected dot / watch-only eye, and a chevron that
 * flips while `open`. Hover is CSS; the parent owns the popup it opens and the
 * store data (it passes formatted strings).
 *
 * With an `email` (an account logged in with Google or email) the text is
 * that email alone, as in the Onboarding design. The email is personal data:
 * it is rendered as text only, never copied into an attribute.
 *
 * Beyond Figma, to keep today's header behaviour: `loading` swaps the balance
 * for a placeholder bar, and an empty `address` shows the network with a
 * "No address" label. Below 450 the text hides so the navbar fits on mobile;
 * the aria-label still names the balance and account. ("No address" stays
 * when there is no network icon to stand in for it.)
 *
 * @example <AppAddressSelector :address="addr" balance="$130.23" connected :open="menuOpen" @click="toggle" />
 */
const props = withDefaults(
  defineProps<{
    /** Full address; seeds the avatar and is truncated when there is no name. */
    address?: string
    name?: string
    /** Login email; shown alone, in place of the balance and the name. */
    email?: string
    /** Formatted fiat balance. */
    balance?: string
    loading?: boolean
    /** False for a watch-only account (shows the eye). */
    connected?: boolean
    networkIcon?: string | null
    open?: boolean
  }>(),
  {
    address: '',
    name: undefined,
    email: undefined,
    balance: '',
    loading: false,
    connected: true,
    networkIcon: undefined,
    open: false,
  },
)

const { t } = useI18n()

const accountLabel = computed(
  () => props.name || truncateAddress(props.address, 6, 4),
)

// Design review: names of 18+ characters show their first 17 and an ellipsis,
// so the pill doesn't stretch the navbar. Counted by code point (emoji-safe).
const NAME_TRUNCATE_LENGTH = 18
const visibleLabel = computed(() => {
  const characters = Array.from(props.name ?? '')
  return characters.length >= NAME_TRUNCATE_LENGTH
    ? `${characters.slice(0, NAME_TRUNCATE_LENGTH - 1).join('')}…`
    : accountLabel.value
})
const isLabelTruncated = computed(
  () => visibleLabel.value !== accountLabel.value,
)

const connectionLabel = computed(() =>
  t(props.connected ? 'multi_address.connected' : 'multi_address.watch_only'),
)

// With an email on show the button is named through aria-labelledby instead.
const namedByEmail = computed(() => !!props.email && !!props.address)
const emailId = useId()
const stateId = useId()

const ariaLabel = computed(() =>
  props.address
    ? [
        // The placeholder hides the balance, so don't announce a stale one.
        props.loading ? t('common.loading') : props.balance,
        accountLabel.value,
        connectionLabel.value,
      ]
        .filter(Boolean)
        .join(', ')
    : t('multi_address.no_address_pill'),
)
</script>
