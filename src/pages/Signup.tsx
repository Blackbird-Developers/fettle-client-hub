import { useState, useEffect, useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Mail, Lock, User, ArrowRight, CheckCircle, Loader2, Gift } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { signupConsentMeta } from "@/lib/signupConsent";
import { clearPendingOAuthSignup, savePendingOAuthSignup } from "@/lib/oauthSignup";
import { BundleFunnelNotice } from "@/components/onboarding/BundleFunnelNotice";
import { rememberReturnTo, safeReturnTo, takeRememberedReturnTo, withReturnTo } from "@/lib/returnTo";

export default function Signup() {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [privacyConsent, setPrivacyConsent] = useState(false);
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [referralCode, setReferralCode] = useState("");
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  const { signUp, signInWithGoogle, user } = useAuth();

  // Capture ?ref=CODE from the referral link / email.
  const refFromUrl = searchParams.get("ref");
  useEffect(() => {
    if (refFromUrl) {
      setReferralCode(refFromUrl.trim().toUpperCase());
    }
  }, [refFromUrl]);

  // Pre-fill ?email= from the portal-adoption emails, so the account uses the
  // same address as their bookings and the hub can match them.
  const emailFromUrl = searchParams.get("email");
  useEffect(() => {
    if (emailFromUrl) {
      setEmail((current) => current || emailFromUrl.trim());
    }
  }, [emailFromUrl]);

  // The page they opened before being asked to sign in (src/lib/returnTo.ts).
  const returnTo = useMemo(() => safeReturnTo(searchParams.get("returnTo")), [searchParams]);

  useEffect(() => {
    if (user) {
      takeRememberedReturnTo();
      navigate(returnTo ?? "/dashboard");
    }
  }, [user, navigate, returnTo]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!privacyConsent) {
      toast({
        title: "Consent required",
        description: "You must agree to the Privacy Policy and Terms of Service to create an account.",
        variant: "destructive",
      });
      return;
    }

    if (password.length < 8) {
      toast({
        title: "Password too short",
        description: "Password must be at least 8 characters.",
        variant: "destructive",
      });
      return;
    }
    
    setIsLoading(true);
    // The verification link comes back to /; ReturnToResume goes on from there.
    rememberReturnTo(returnTo);
    
    // No session until the email is verified, so the sign-up trigger records
    // the consent from this metadata (src/lib/signupConsent.ts).
    const consent = signupConsentMeta({ privacyAndTerms: privacyConsent, marketing: marketingConsent });
    const { error } = await signUp(email, password, firstName, lastName, referralCode, consent);
    
    if (error) {
      setIsLoading(false);
      toast({
        title: "Sign up failed",
        description: error.message.includes("already registered")
          ? "An account with this email already exists."
          : error.message,
        variant: "destructive",
      });
      return;
    }

    // Show email verification message
    setIsLoading(false);
    setEmailSent(true);
    
    toast({
      title: "Verification email sent!",
      description: "Please check your inbox and click the link to verify your email.",
    });
  };

  const handleGoogleSignIn = async () => {
    if (!privacyConsent) {
      toast({
        title: "Consent required",
        description: "You must agree to the Privacy Policy and Terms of Service to create an account.",
        variant: "destructive",
      });
      return;
    }

    setIsGoogleLoading(true);
    rememberReturnTo(returnTo);
    // Google can't carry these with the sign-up, so keep them until the person
    // is back and signed in; AuthContext records them (src/lib/oauthSignup.ts).
    savePendingOAuthSignup(
      signupConsentMeta({ privacyAndTerms: privacyConsent, marketing: marketingConsent }),
      referralCode,
    );
    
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
      clearPendingOAuthSignup();
      clearTimeout(timeoutId);
      setIsGoogleLoading(false);
      toast({
        title: "Google sign in failed",
        description: error.message,
        variant: "destructive",
      });
    }
  };

  // Show email verification success screen
  if (emailSent) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <div className="w-full max-w-md animate-fade-in">
          <div className="text-center mb-8">
            <Link to="/" className="inline-block">
              <span className="font-heading text-4xl font-bold text-primary">fettle</span>
              <span className="text-sm text-muted-foreground">.ie</span>
            </Link>
          </div>

          <Card className="border-border/50 shadow-elevated">
            <CardHeader className="text-center">
              <div className="mx-auto mb-4 w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center">
                <CheckCircle className="h-8 w-8 text-primary" />
              </div>
              <CardTitle className="font-heading text-2xl">Check your email</CardTitle>
              <CardDescription className="text-base">
                We've sent a verification link to
              </CardDescription>
              <p className="font-medium text-foreground mt-1">{email}</p>
            </CardHeader>
            <CardContent className="space-y-4">
              <BundleFunnelNotice mode="verify" />
              <div className="bg-muted/50 rounded-lg p-4 text-sm text-muted-foreground">
                <p className="mb-2">
                  Click the link in the email to verify your account and complete your registration.
                </p>
                <p>
                  If you don't see the email, check your spam folder.
                </p>
              </div>
              
              <div className="text-center space-y-2">
                <Button 
                  variant="outline" 
                  className="w-full"
                  onClick={() => setEmailSent(false)}
                >
                  Use a different email
                </Button>
                <Link to={withReturnTo("/login", returnTo)}>
                  <Button variant="ghost" className="w-full">
                    Back to login
                  </Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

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
          <p className="mt-2 text-muted-foreground">Start your therapy journey</p>
        </div>

        <BundleFunnelNotice mode="signup" />

        <Card className="border-border/50 shadow-elevated">
          <CardHeader className="text-center">
            <CardTitle className="font-heading text-2xl">Create an account</CardTitle>
            <CardDescription>Enter your details to get started</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="firstName">First Name</Label>
                  <div className="relative">
                    <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="firstName"
                      placeholder="Sarah"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      className="pl-10"
                      required
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="lastName">Last Name</Label>
                  <Input
                    id="lastName"
                    placeholder="Murphy"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="email"
                    type="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="pl-10"
                    required
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="password"
                    type="password"
                    placeholder="Create a password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="pl-10"
                    required
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Must be at least 8 characters
                </p>
              </div>

              {/* Referral code (optional, prefilled from a referral link) */}
              <div className="space-y-2">
                <Label htmlFor="referralCode">
                  Referral code{" "}
                  <span className="text-muted-foreground font-normal">
                    (optional)
                  </span>
                </Label>
                <div className="relative">
                  <Gift className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="referralCode"
                    placeholder="FET-XXXXXX"
                    value={referralCode}
                    onChange={(e) =>
                      setReferralCode(e.target.value.toUpperCase())
                    }
                    className="pl-10 uppercase tracking-wider"
                  />
                </div>
                {referralCode && (
                  <p className="text-xs text-success flex items-center gap-1.5">
                    <Gift className="h-3 w-3 shrink-0" />
                    You've been referred! You'll get €20 credit after you pay for
                    your first session.
                  </p>
                )}
              </div>

              {/* Consent Checkboxes */}
              <div className="space-y-3 pt-2">
                <div className="flex items-start space-x-3">
                  <Checkbox
                    id="privacy"
                    checked={privacyConsent}
                    onCheckedChange={(checked) => setPrivacyConsent(!!checked)}
                    required
                  />
                  <div className="space-y-1">
                    <Label htmlFor="privacy" className="text-sm font-normal cursor-pointer leading-tight">
                      I agree to the{" "}
                      <Link to="/privacy" className="text-primary hover:underline" target="_blank">
                        Privacy Policy
                      </Link>{" "}
                      and{" "}
                      <Link to="/terms" className="text-primary hover:underline" target="_blank">
                        Terms of Service
                      </Link>
                      <span className="text-destructive"> *</span>
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Required to create an account
                    </p>
                  </div>
                </div>

                <div className="flex items-start space-x-3">
                  <Checkbox
                    id="marketing"
                    checked={marketingConsent}
                    onCheckedChange={(checked) => setMarketingConsent(!!checked)}
                  />
                  <div className="space-y-1">
                    <Label htmlFor="marketing" className="text-sm font-normal cursor-pointer leading-tight">
                      Send me updates about new services and promotions
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Optional - you can change this anytime
                    </p>
                  </div>
                </div>
              </div>

              <Button 
                type="submit" 
                className="w-full gap-2 shadow-soft" 
                disabled={isLoading || !privacyConsent}
              >
                {isLoading ? "Creating account..." : "Create account"}
                <ArrowRight className="h-4 w-4" />
              </Button>
            </form>

            <div className="relative my-6">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t border-border" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-card px-2 text-muted-foreground">Or continue with</span>
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              className="w-full gap-2"
              onClick={handleGoogleSignIn}
              disabled={isGoogleLoading || !privacyConsent}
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
            {!privacyConsent && (
              <p className="mt-2 text-xs text-center text-muted-foreground">
                Tick the Privacy Policy and Terms box above to continue with Google.
              </p>
            )}

            <p className="mt-4 text-xs text-center text-muted-foreground">
              Your data is protected under GDPR and Irish Data Protection Act 2018.
              Read our{" "}
              <Link to="/privacy" className="text-primary hover:underline">Privacy Policy</Link>
              {" "}for details.
            </p>

            <div className="mt-6 text-center text-sm text-muted-foreground">
              Already have an account?{" "}
              <Link to={withReturnTo("/login", returnTo)} className="text-primary font-medium hover:underline">
                Sign in
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
