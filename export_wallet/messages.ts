import en from '@/i18n/locales/settings/en.json'
import es from '@/i18n/locales/settings/es.json'
import zh from '@/i18n/locales/settings/zh.json'
import type { ExportNetwork } from '@/utils/walletExportLink'

/**
 * The export page's words. The page is not part of the Vue app, so it reads
 * the app's own locale files directly instead of going through vue-i18n.
 *
 * The words are those for the Ethereum wallet, where the page gives the
 * recovery phrase. Under `bitcoin` are the ones that differ for the Bitcoin
 * wallet, where it gives a private key.
 */
type LocaleWords = typeof en.settings.export_page
export type ExportPageMessages = Omit<LocaleWords, 'bitcoin'>

// A Map, not an object: the saved value is whatever storage holds, and a
// name such as "constructor" must not find anything.
const BY_LOCALE = new Map<string, LocaleWords>([
  ['en', en.settings.export_page],
  ['es', es.settings.export_page],
  ['zh', zh.settings.export_page],
])

/** The language the user picked in the app (`mew-locale`), when it can be read. */
const savedLocale = (): string => {
  try {
    return localStorage.getItem('mew-locale') ?? 'en'
  } catch {
    return 'en'
  }
}

/** The page's words for the wallet of this network, in this language. */
export const exportPageMessages = (
  network: ExportNetwork = 'ethereum',
  locale: string = savedLocale(),
): ExportPageMessages => {
  const { bitcoin, ...words } = BY_LOCALE.get(locale) ?? en.settings.export_page
  return network === 'bitcoin' ? { ...words, ...bitcoin } : words
}
