import { createWebHistory, type RouterHistory } from 'vue-router'
import { holdOAuthReply } from '@/modules/access/common/oauthReply'

/**
 * The router's history. It reads the page address as it is made, and what it
 * reads becomes the first route: the address Sentry and analytics record.
 * The reply to a Google login is therefore taken out of the address first
 * (see `oauthReply`), here, so that no order of imports can put the router
 * ahead of it.
 */
export const createAppHistory = (): RouterHistory => {
  holdOAuthReply()
  return createWebHistory(import.meta.env.BASE_URL)
}
