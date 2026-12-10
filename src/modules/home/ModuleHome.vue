<template>
  <div class="w-full">
    <AppHomeSection
      v-for="s in visible"
      :key="s.id"
      :title="s.titleKey ? t(s.titleKey) : undefined"
      :subtitle="s.subtitleKey ? t(s.subtitleKey) : undefined"
    >
      <component :is="s.component" />
    </AppHomeSection>
    <PasskeyPromptCard />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useWalletStore } from '@/stores/walletStore'
import AppHomeSection from '@/components/AppHomeSection.vue'
import PasskeyPromptCard from './components/PasskeyPromptCard.vue'
import { homeSections } from './homeSections'

const { t } = useI18n()
const walletStore = useWalletStore()
const visible = computed(() =>
  homeSections.filter(
    s =>
      (s.isOn?.() ?? true) &&
      (s.visibleWhen === 'always' ||
        (s.visibleWhen === 'connected') === walletStore.isWalletConnected),
  ),
)
</script>
