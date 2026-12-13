import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { Loader2 } from 'lucide-react';
import {
  parseBundleFunnelParams,
  readBundleFunnelIntent,
  saveBundleFunnelIntent,
} from '@/lib/bundleFunnel';
import { setPackagesIntent } from '@/lib/packagesIntent';

export default function Packages() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  useEffect(() => {
    if (loading) return;

    // fettle.ie therapy-page link (?bundle=6&therapy=anxiety): remember the
    // choice across sign-in / registration, then run the onboarding funnel.
    const funnel = parseBundleFunnelParams(searchParams);
    if (funnel) {
      saveBundleFunnelIntent(funnel);
      navigate(user ? '/get-started' : '/login', { replace: true });
      return;
    }

    // Mid-funnel with nothing new chosen: continue to the first session.
    // (PaymentRedirectHandler now sends funnel bundle buyers to /get-started
    // directly, and no longer comes here.)
    if (user && readBundleFunnelIntent()) {
      navigate('/get-started', { replace: true });
      return;
    }

    // The bundle modal opens on the dashboard (PackagesPromo). The intent is
    // kept for 7 days, so a new client who registers and verifies in another
    // tab still gets there; the sign-in pages say so (BundleFunnelNotice).
    setPackagesIntent();
    navigate(user ? '/dashboard' : '/login', { replace: true });
  }, [user, loading, navigate, searchParams]);

  // Show loading while determining auth state
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
    </div>
  );
}
