import { Navigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useIsAdmin } from '@/hooks/useAdmin';
import { useTherapistAccount } from '@/hooks/useTherapist';
import { Loader2 } from 'lucide-react';

interface CustomerOnlyProps {
  children: React.ReactNode;
}

// Admins only use the admin area, so customer pages send them to /admin.
// Therapists only use the therapist area, so customer pages send them to
// /therapist. Logged-out visitors and customers see the page as normal.
export function CustomerOnly({ children }: CustomerOnlyProps) {
  const { user, loading } = useAuth();
  const { data: isAdmin, isLoading: roleLoading } = useIsAdmin();
  const { data: therapist, isLoading: therapistLoading } = useTherapistAccount();

  if (loading || (user && (roleLoading || therapistLoading))) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (user && isAdmin) {
    return <Navigate to="/admin" replace />;
  }

  if (user && therapist) {
    return <Navigate to="/therapist" replace />;
  }

  return <>{children}</>;
}
