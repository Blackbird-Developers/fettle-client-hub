import { readBundleFunnelIntent } from '@/lib/bundleFunnel';

/**
 * Where to go once a redirect-wallet payment has gone through. A bundle buyer
 * in the fettle.ie bundle funnel carries on to book their first session;
 * anyone else goes to the dashboard. Never /packages: that opens the bundle
 * list again, straight after they've bought one.
 */
export function afterRedirectPaymentPath(type: 'session' | 'package' | undefined): string {
  if (type !== 'package') return '/sessions';
  return readBundleFunnelIntent() ? '/get-started' : '/dashboard';
}
