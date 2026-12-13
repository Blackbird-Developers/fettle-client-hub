import { useState, useEffect, useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Mail, Lock, ArrowRight, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { BundleFunnelNotice } from "@/components/onboarding/BundleFunnelNotice";
import { NewToFettleNotice } from "@/components/auth/NewToFettleNotice";
import { LastUsedFrame } from "@/components/auth/LastUsedFrame";
import { VerifyEmailNotice } from "@/components/auth/VerifyEmailNotice";
import { isEmailNotConfirmed } from "@/lib/auth/verificationEmail";
import { getLastSignInMethod } from "@/lib/lastSignInMethod";
import { rememberReturnTo, safeReturnTo, takeRememberedReturnTo, withReturnTo } from "@/lib/returnTo";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  // Set when the password was right but the email isn't verified yet.
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  const { signIn, signInWithGoogle, user } = useAuth();
  // How this browser signed in last time, for the "Last used" badge.
  const [lastMethod] = useState(getLastSignInMethod);

  // Only safe relative paths (no protocol-relative or external URLs).
  const requestedReturnTo = useMemo(() => safeReturnTo(searchParams.get("returnTo")), [searchParams]);
  const returnTo = requestedReturnTo ?? "/dashboard";

  useEffect(() => {
    if (user) {
      // Going there now, so a page remembered for Google isn't used later.
      takeRememberedReturnTo();
      navigate(returnTo);
    }
  }, [user, navigate, returnTo]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    
    const { error } = await signIn(email, password);
    
    if (error) {
      setIsLoading(false);
      if (isEmailNotConfirmed(error)) {
        setUnverifiedEmail(email);
        return;
      }
      setUnverifiedEmail(null);
      toast({
        title: "Sign in failed",
        description: error.message === "Invalid login credentials" 
          ? "Invalid email or password. Please try again."
          : error.message,
        variant: "destructive",
      });
      return;
    }
    
    toast({
      title: "Welcome back!",
      description: "You've successfully signed in.",
    });
    navigate(returnTo);
  };

  const handleGoogleSignIn = async () => {
    setIsGoogleLoading(true);
    // Google comes back to /dashboard; ReturnToResume goes on from there.
    rememberReturnTo(requestedReturnTo);
    
    // Set a timeout to reset loading state if OAuth takes too long
    const timeoutId = setTimeout(() => {
      setIsGoogleLoading(false);
      toast({
        title: "Connection timeout",
        description: "Google sign in is taking too long. Please try again.",
        variant: "destructive",
      });
    }, 30000); // 30 seconds timeout
    
    const { error } = await signInWithGoogle();
    
    if (error) {
      clearTimeout(timeoutId);
      setIsGoogleLoading(false);
      toast({
        title: "Google sign in failed",
        description: error.message,
        variant: "destructive",
      });
    }
  };

  // Someone who signed in with Google last time sees Google first; everyone
  // else keeps the usual order, email first.
  const googleFirst = lastMethod === "google";

  const emailForm = (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <div className="relative">
          <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            id="email"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              // The notice is about the address that was tried.
              setUnverifiedEmail(null);
            }}
            className="pl-10"
            required
          />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="password">Password</Label>
          <Link to="/forgot-password" className="text-xs text-primary hover:underline">
            Forgot password?
          </Link>
        </div>
        <div className="relative">
          <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            id="password"
            type="password"
            placeholder="Enter your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="pl-10"
            required
          />
        </div>
      </div>

      <LastUsedFrame active={lastMethod === "email"} badgeId="last-used-email">
        <Button
          type="submit"
          className="w-full gap-2 shadow-soft"
          disabled={isLoading}
          aria-describedby={lastMethod === "email" ? "last-used-email" : undefined}
        >
          {isLoading ? "Signing in..." : "Sign in"}
          <ArrowRight className="h-4 w-4" />
        </Button>
      </LastUsedFrame>
    </form>
  );

  const googleButton = (
    <LastUsedFrame active={lastMethod === "google"} badgeId="last-used-google">
      <Button
        type="button"
        variant="outline"
        className="w-full gap-2"
        onClick={handleGoogleSignIn}
        disabled={isGoogleLoading}
        aria-describedby={lastMethod === "google" ? "last-used-google" : undefined}
      >
        <svg className="h-4 w-4" viewBox="0 0 24 24">
          <path
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            fill="#4285F4"
          />
          <path
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            fill="#34A853"
          />
          <path
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            fill="#FBBC05"
          />
          <path
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            fill="#EA4335"
          />
        </svg>
        {isGoogleLoading ? "Signing in..." : "Continue with Google"}
      </Button>
    </LastUsedFrame>
  );

  const divider = (label: string) => (
    <div className="relative my-6">
      <div className="absolute inset-0 flex items-center">
        <span className="w-full border-t border-border" />
      </div>
      <div className="relative flex justify-center text-xs uppercase">
        <span className="bg-card px-2 text-muted-foreground">{label}</span>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4 relative">
      {/* Google OAuth Loading Overlay */}
      {isGoogleLoading && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-4 p-6 rounded-lg bg-card shadow-elevated border border-border/50">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
            <p className="text-sm font-medium text-foreground">Connecting to Google...</p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsGoogleLoading(false)}
              className="text-muted-foreground hover:text-foreground"
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
      
      <div className="w-full max-w-md animate-fade-in">
        {/* Logo */}
        <div className="text-center mb-8">
          <Link to="/" className="inline-block">
            <span className="font-heading text-4xl font-bold text-primary">fettle</span>
            <span className="text-sm text-muted-foreground">.ie</span>
          </Link>
          <p className="mt-2 text-muted-foreground">Your therapy journey starts here</p>
        </div>

        <BundleFunnelNotice
          mode="login"
          fallback={requestedReturnTo && <NewToFettleNotice returnTo={requestedReturnTo} />}
        />

        <Card className="border-border/50 shadow-elevated">
          <CardHeader className="text-center">
            <CardTitle className="font-heading text-2xl">Welcome back</CardTitle>
            <CardDescription>Sign in to access your dashboard</CardDescription>
          </CardHeader>
          <CardContent>
            {unverifiedEmail && <VerifyEmailNotice email={unverifiedEmail} />}
            {googleFirst ? (
              <>
                {googleButton}
                {divider("Or sign in with email")}
                {emailForm}
              </>
            ) : (
              <>
                {emailForm}
                {divider("Or continue with")}
                {googleButton}
              </>
            )}

            <div className="mt-6 text-center text-sm text-muted-foreground">
              Don't have an account?{" "}
              <Link to={withReturnTo("/signup", requestedReturnTo)} className="text-primary font-medium hover:underline">
                Sign up
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
