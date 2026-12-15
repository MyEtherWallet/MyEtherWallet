import { describe, expect, it } from 'vitest'
import {
  missingProductionEnv,
  productionEnvError,
} from '../../../build_checks/productionEnv'

const COMPLETE = {
  VITE_BUILD_MODE: 'production',
  VITE_MEW_WALLET_API: 'https://wallet.example',
  VITE_PRIVY_APP_ID: 'app-id',
  VITE_PRIVY_CLIENT_ID: 'client-id',
}
const without = (name: keyof typeof COMPLETE) => ({
  ...COMPLETE,
  [name]: undefined,
})

describe('what a production build must be given', () => {
  it('is all there when every value is set', () => {
    expect(missingProductionEnv(COMPLETE)).toEqual([])
    expect(productionEnvError(COMPLETE)).toBeNull()
  })

  // Without it the app talks to the QA wallet API: email choices, prices and
  // purchases of production users would go there.
  it('includes the wallet API, which otherwise falls back to QA', () => {
    expect(missingProductionEnv(without('VITE_MEW_WALLET_API'))).toEqual([
      'VITE_MEW_WALLET_API',
    ])
  })

  it('includes the Privy app id, without which no Google or email login works', () => {
    expect(missingProductionEnv(without('VITE_PRIVY_APP_ID'))).toEqual([
      'VITE_PRIVY_APP_ID',
    ])
  })

  // Without it Privy treats the build as the app's default client, with that
  // client's origins and session settings.
  it('includes the Privy client id, without which the default client is used', () => {
    expect(missingProductionEnv(without('VITE_PRIVY_CLIENT_ID'))).toEqual([
      'VITE_PRIVY_CLIENT_ID',
    ])
  })

  it('counts a value of nothing but spaces as missing', () => {
    expect(
      missingProductionEnv({ ...COMPLETE, VITE_PRIVY_APP_ID: '  ' }),
    ).toEqual(['VITE_PRIVY_APP_ID'])
  })

  it('names every missing value at once', () => {
    expect(missingProductionEnv({ VITE_BUILD_MODE: 'production' })).toEqual([
      'VITE_MEW_WALLET_API',
      'VITE_PRIVY_APP_ID',
      'VITE_PRIVY_CLIENT_ID',
    ])
  })

  it('says which values are missing, so the build log is enough to fix it', () => {
    const error = productionEnvError(without('VITE_PRIVY_CLIENT_ID'))

    expect(error).toContain('VITE_PRIVY_CLIENT_ID')
    expect(error).not.toContain('VITE_PRIVY_APP_ID')
    expect(error).toContain('VITE_BUILD_MODE=production')
  })

  it.each([undefined, 'dev'])(
    'asks nothing of a build whose mode is %s: branch and local builds fall back',
    mode => {
      expect(missingProductionEnv({ VITE_BUILD_MODE: mode })).toEqual([])
      expect(productionEnvError({ VITE_BUILD_MODE: mode })).toBeNull()
    },
  )
})
