export type CustomAssetsView = 'list' | 'add' | null

/** One row of the Custom assets list; balance and fiat come pre-formatted. */
export interface CustomAssetRow {
  address: string
  symbol: string
  name: string
  /** e.g. "1,500.00 PNDA" */
  balance: string
  /** e.g. "$1.20" */
  fiat: string
  hidden: boolean
  logoUrl?: string
}
