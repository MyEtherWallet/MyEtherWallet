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

const render = (network?: 'ethereum' | 'bitcoin') =>
  mount(SettingsPhraseAcknowledge, {
    props: { network },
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

  it('says nothing of a private key for the Ethereum wallet', () => {
    const text = render('ethereum').text()

    expect(text).toContain('settings.phrase.warning')
    expect(text).toContain('settings.phrase.view')
    expect(text).not.toContain('settings.phrase.bitcoin')
  })

  // The Bitcoin wallet has a key of its own, which the recovery phrase does
  // not hold: all it gives is a private key, in WIF.
  describe('for the Bitcoin wallet', () => {
    it('says that only a private key in WIF is exported', () => {
      expect(render('bitcoin').text()).toContain(
        'settings.phrase.bitcoin.wif_only',
      )
    })

    it('warns about the private key, and names it on its button', () => {
      const text = render('bitcoin').text()

      for (const key of ['warning', 'rule_share', 'rule_ask', 'view']) {
        expect(text).toContain(`settings.phrase.bitcoin.${key}`)
        expect(text).not.toContain(`settings.phrase.${key}`)
      }
    })

    it('keeps what holds for any secret', () => {
      const text = render('bitcoin').text()

      expect(text).toContain('settings.phrase.before_title')
      expect(text).toContain('settings.phrase.rule_offline')
      expect(text).toContain('settings.phrase.next_step')
    })

    it('still asks to go on from its button', async () => {
      const w = render('bitcoin')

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
      'has words that say WIF, and none of the phrase as its own, in %s',
      (_language, words) => {
        const { wif_only, warning, rule_share, rule_ask, view } =
          words.settings.phrase.bitcoin
        const phrase = words.settings.recovery_phrase

        expect(wif_only).toContain('WIF')
        for (const text of [warning, rule_share, rule_ask, view])
          expect(text.toLowerCase()).not.toContain(phrase.toLowerCase())
      },
    )
  })

  it('goes back from its back arrow', async () => {
    const w = render()

    await w.get('button[aria-label="common.back"]').trigger('click')

    expect(w.emitted('back')).toHaveLength(1)
  })
})
