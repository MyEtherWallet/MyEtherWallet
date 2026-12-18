import type { IconName } from '@/components/icon/icons'

export enum ToastType {
  Success = 'success',
  Error = 'error',
  Warning = 'warning',
  Info = 'info',
}

export interface ToastLink {
  title: string
  url: string
}

export interface Toast {
  id?: string
  type?: ToastType
  /** Replaces the type's status glyph (the tone stays the type's). */
  icon?: IconName
  text: string
  textSecondary?: string
  link?: ToastLink
  /** In-app CTA; wins over `link`. The toast closes after it runs. */
  action?: { title: string; onClick: () => void }
  duration?: number
  isInfinite?: boolean
  tradeStatus?: {
    kind: 'processing' | 'completed'
    toTokenIcon?: string
    toSymbol?: string
    toTokenIsStock?: boolean
  }
}
