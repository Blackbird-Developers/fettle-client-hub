import { Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useTherapistAccount } from '@/hooks/useTherapist';

interface TherapistOnlyProps {
  children: React.ReactNode;
}

// The therapist area is only for accounts an admin has linked to a therapist
// calendar. Everyone else goes back to their own dashboard. The server checks
// the link again on every request, so this guard is for the screen only.
export function TherapistOnly({ children }: TherapistOnlyProps) {
  const { user, loading } = useAuth();
  const { data: account, isLoading } = useTherapistAccount();

  if (loading || (user && isLoading)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;
  if (!account) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}
