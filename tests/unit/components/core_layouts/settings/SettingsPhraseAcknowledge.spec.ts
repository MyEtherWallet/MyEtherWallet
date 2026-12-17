import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('vue-i18n', async importOriginal => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

import SettingsPhraseAcknowledge from '@/components/core_layouts/settings/SettingsPhraseAcknowledge.vue'
import en from '@/i18n/locales/settings/en.json'
import es from '@/i18n/locales/settings/es.json'
import zh from '@/i18n/locales/settings/zh.json'

const render = (secret?: 'phrase' | 'key') =>
  mount(SettingsPhraseAcknowledge, {
    props: { secret },
    global: { mocks: { $t: (key: string) => key } },
  })

describe('SettingsPhraseAcknowledge', () => {
  it('warns what the phrase gives access to and how to keep it', () => {
    const text = render().text()

    expect(text).toContain('settings.phrase.before_title')
    expect(text).toContain('settings.phrase.rule_share')
    expect(text).toContain('settings.phrase.rule_ask')
    expect(text).toContain('settings.phrase.rule_offline')
  })

  it('says the phrase opens on a separate page with a new login, before the user goes there', () => {
    expect(render().text()).toContain('settings.phrase.next_step')
  })

  it('asks to view the phrase from its button', async () => {
    const w = render()

    await w
      .findAll('button')
      .find(b => b.text().includes('settings.phrase.view'))!
      .trigger('click')

    expect(w.emitted('view')).toHaveLength(1)
  })

  it('says nothing of a private key for the Recovery Phrase', () => {
    const text = render('phrase').text()

    expect(text).toContain('settings.phrase.warning')
    expect(text).toContain('settings.phrase.view')
    expect(text).not.toContain('settings.phrase.bitcoin')
  })

  // The Bitcoin wallet's own way out: its private key, in WIF. The Recovery
  // Phrase restores that wallet too, and the screen says so.
  describe("for the Bitcoin wallet's private key", () => {
    it('says that only a private key in WIF is exported', () => {
      expect(render('key').text()).toContain('settings.phrase.bitcoin.wif_only')
    })

    it('warns about the private key, and names it on its button', () => {
      const text = render('key').text()

      for (const key of ['warning', 'rule_share', 'rule_ask', 'view']) {
        expect(text).toContain(`settings.phrase.bitcoin.${key}`)
        expect(text).not.toContain(`settings.phrase.${key}`)
      }
    })

    it('keeps what holds for any secret', () => {
      const text = render('key').text()

      expect(text).toContain('settings.phrase.before_title')
      expect(text).toContain('settings.phrase.rule_offline')
      expect(text).toContain('settings.phrase.next_step')
    })

    it('still asks to go on from its button', async () => {
      const w = render('key')

      await w
        .findAll('button')
        .find(b => b.text().includes('settings.phrase.bitcoin.view'))!
        .trigger('click')

      expect(w.emitted('view')).toHaveLength(1)
    })

    it.each([
      ['en', en],
      ['es', es],
      ['zh', zh],
    ])(
      'has words that say WIF and that the phrase restores this wallet too, in %s',
      (_language, words) => {
        const { wif_only, warning, rule_share, rule_ask, view } =
          words.settings.phrase.bitcoin
        const phrase = words.settings.recovery_phrase

        expect(wif_only).toContain('WIF')
        expect(wif_only.toLowerCase()).toContain(phrase.toLowerCase())
        for (const text of [warning, rule_share, rule_ask, view])
          expect(text.toLowerCase()).not.toContain(phrase.toLowerCase())
      },
    )

    // What these screens said until the two wallets were found to share
    // one seed.
    it('no longer says that the wallet has a key of its own, apart from the phrase', () => {
      const { wif_only } = en.settings.phrase.bitcoin

      expect(wif_only).not.toContain('its own key')
      expect(wif_only).not.toContain('does not include')
    })
  })

  // The phrase opens both wallets of the account.
  it.each([
    ['en', en, 'Bitcoin'],
    ['es', es, 'Bitcoin'],
    ['zh', zh, '比特币'],
  ])(
    'warns that the phrase gives access to the Bitcoin wallet too, in %s',
    (_language, words, bitcoin) => {
      expect(words.settings.phrase.warning).toContain(bitcoin)
    },
  )

  it('goes back from its back arrow', async () => {
    const w = render()

    await w.get('button[aria-label="common.back"]').trigger('click')

    expect(w.emitted('back')).toHaveLength(1)
  })
})
