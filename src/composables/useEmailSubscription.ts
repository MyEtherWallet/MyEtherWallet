import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { watchDebounced } from '@vueuse/core'
import { useToastStore } from '@/stores/toastStore'
import { ToastType } from '@/types/notification'
import { subscribeToEmailUpdates } from '@/utils/emailUpdates'
import { captureException } from '@sentry/vue'

export const useEmailSubscription = () => {
  const { t } = useI18n()
  const toastStore = useToastStore()

  const email = ref('')
  const isValidEmail = ref<boolean>(true)
  // Store the i18n key (not the resolved string) so the message re-translates
  // reactively when the locale changes — resolving with t() into a plain ref
  // would freeze the message in whatever locale was active at validation time.
  const emailErrorKey = ref<string | undefined>(undefined)
  const emailErrorMessage = computed(() =>
    emailErrorKey.value ? t(emailErrorKey.value) : undefined,
  )

  // Valid Email:
  const validateEmail = () => {
    isValidEmail.value = true
    if (email.value === '' || email.value === undefined) {
      emailErrorKey.value = 'common.subscribe.email_required'
      isValidEmail.value = false
    } else {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
      isValidEmail.value = emailRegex.test(email.value)
      emailErrorKey.value = isValidEmail.value
        ? undefined
        : 'common.subscribe.email_invalid'
    }
  }
  const isLoading = ref(false)

  watchDebounced(
    email,
    () => {
      validateEmail()
    },
    { debounce: 500, maxWait: 1500 },
  )

  // Adds the address to the updates list. A Privy account's "Email
  // notifications" switch adds to the same list and takes off it (see
  // utils/emailUpdates.ts).
  const subscribeToUpdates = async (): Promise<boolean> => {
    validateEmail()
    if (isValidEmail.value && email.value !== '') {
      isLoading.value = true
      try {
        await subscribeToEmailUpdates(email.value)
        toastStore.addToastMessage({
          text: t('common.subscribe.success'),
        })
        isLoading.value = false
        return true
      } catch (e) {
        captureException(e)
        toastStore.addToastMessage({
          text: t('common.something_went_wrong'),
          textSecondary: t('common.subscribe.error'),
          type: ToastType.Error,
        })
        isLoading.value = false
        return false
      }
    }
    return false
  }

  return {
    email,
    isValidEmail,
    emailErrorMessage,
    validateEmail,
    subscribeToUpdates,
    isLoading,
  }
}
