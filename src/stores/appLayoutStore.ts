import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { ExportSecret } from '@/utils/walletExportLink'

export const useAppLayoutStore = defineStore('useAppLayoutStore', () => {
  const isOverflowHidden = ref(false)
  const isNotificationsOpen = ref(false)
  const isSettingsOpen = ref(false)
  // Manage-accounts popup open state lives here (not as a local ref in
  // TheAddressMenu) so it survives header re-renders/re-mounts triggered by
  // network changes — otherwise a local ref resets to false and the popup closes.
  const isManageAccountsOpen = ref(false)
  // Set by openRecoveryPhrase() and openPrivateKey(). Settings reads it once:
  // it opens on its "Before you continue" screen for that secret instead of
  // its main list, and clears it.
  const secretRequested = ref<ExportSecret | null>(null)

  const openSecret = (secret: ExportSecret): void => {
    secretRequested.value = secret
    isSettingsOpen.value = true
  }
  /**
   * Open Settings on its Recovery Phrase screen ("Before you continue"), for
   * an entry point outside Settings: the account menu's "View Recovery Phrase".
   */
  const openRecoveryPhrase = (): void => openSecret('phrase')
  /** The same for the account menu's "View Private Key". */
  const openPrivateKey = (): void => openSecret('key')

  return {
    isOverflowHidden,
    isNotificationsOpen,
    isSettingsOpen,
    isManageAccountsOpen,
    secretRequested,
    openRecoveryPhrase,
    openPrivateKey,
  }
})
