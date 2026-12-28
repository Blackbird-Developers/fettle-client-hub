import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { RetentionPeriods } from "@/components/legal/RetentionPeriods";
import { ArrowLeft, Archive, Mail, Trash2, UserX } from "lucide-react";

// Public page, no sign-in: Google Play asks for a web address where someone
// can find out how to delete their MyFettle account and data (MA-55). The
// address goes in the Play Console, so it must not change.
//
// Google also wants the app's name here as its listing shows it, so change it
// here if the listing's name changes.
//
// "What is deleted" follows supabase/functions/delete-user-account. "What we
// keep" shares its periods with the Privacy Policy and must be confirmed by
// Fettle before any change to it.
export default function DeleteAccount() {
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border/50 bg-card/50 backdrop-blur-sm sticky top-0 z-50">
        <div className="container mx-auto px-4 py-4 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2">
            <span className="font-heading text-2xl font-bold text-primary">fettle</span>
            <span className="text-sm text-muted-foreground">.ie</span>
          </Link>
          <Link to="/login">
            <Button variant="outline" size="sm">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Login
            </Button>
          </Link>
        </div>
      </header>

      <main className="container mx-auto px-4 py-8 max-w-4xl">
        <div className="mb-8 text-center">
          <h1 className="font-heading text-4xl font-bold text-foreground mb-2">Delete your MyFettle account</h1>
          <p className="text-muted-foreground">
            How to delete your account and data, in the MyFettle app ("Fettle: Therapy for All" in the App Store and
            Google Play) or on my.fettle.ie.
          </p>
        </div>

        <div className="space-y-6">
          <Card className="border-border/50">
            <CardHeader>
              <CardTitle className="font-heading flex items-center gap-2">
                <UserX className="h-5 w-5 text-primary" />
                Delete it yourself
              </CardTitle>
            </CardHeader>
            <CardContent className="prose prose-sm max-w-none text-muted-foreground">
              <p>The steps are the same in the MyFettle app and on my.fettle.ie:</p>
              <ol className="list-decimal list-inside space-y-1">
                <li>Sign in.</li>
                <li>Open Profile.</li>
                <li>Under Danger Zone, choose Delete Account.</li>
                <li>Type DELETE MY ACCOUNT to confirm.</li>
              </ol>
              <p>Your account is deleted straight away, and this can't be undone.</p>
              <p>
                Deleting your account doesn't cancel sessions you have booked. Cancel or reschedule those first, or
                contact us.
              </p>
            </CardContent>
          </Card>

          <Card className="border-border/50">
            <CardHeader>
              <CardTitle className="font-heading flex items-center gap-2">
                <Mail className="h-5 w-5 text-primary" />
                If you can't sign in
              </CardTitle>
            </CardHeader>
            <CardContent className="prose prose-sm max-w-none text-muted-foreground">
              <p>
                Email{" "}
                <a href="mailto:hello@fettle.ie?subject=Delete%20my%20MyFettle%20account" className="text-primary hover:underline">
                  hello@fettle.ie
                </a>{" "}
                from the email address on your account and ask us to delete it. We will respond within 1 month.
              </p>
            </CardContent>
          </Card>

          <Card className="border-border/50">
            <CardHeader>
              <CardTitle className="font-heading flex items-center gap-2">
                <Trash2 className="h-5 w-5 text-primary" />
                What is deleted
              </CardTitle>
            </CardHeader>
            <CardContent className="prose prose-sm max-w-none text-muted-foreground">
              <ul className="list-disc list-inside space-y-1">
                <li>Your sign-in, so the account can no longer be used</li>
                <li>Your profile: name, email address and notification settings</li>
                <li>Health insurance details you saved</li>
                <li>Your consent records</li>
                <li>Your activity history and achievements in MyFettle</li>
                <li>Your referral code and any referral credit you haven't used</li>
                <li>The phones registered to receive your notifications</li>
              </ul>
            </CardContent>
          </Card>

          <Card className="border-border/50">
            <CardHeader>
              <CardTitle className="font-heading flex items-center gap-2">
                <Archive className="h-5 w-5 text-primary" />
                What we keep
              </CardTitle>
            </CardHeader>
            <CardContent className="prose prose-sm space-y-3 max-w-none text-muted-foreground">
              <p>
                Some records are held outside your MyFettle account and are not removed when you delete it. We keep them
                for these periods, unless the law or a legal claim means we need them longer:
              </p>
              <RetentionPeriods />
              <p>
                <strong>Sessions left on a bundle</strong> stay available on the bundle's usual terms. Contact us at
                hello@fettle.ie or 01 913 1090 when you want to use them.
              </p>
              <p>
                Our{" "}
                <Link to="/privacy" className="text-primary hover:underline">
                  Privacy Policy
                </Link>{" "}
                explains your rights over your information. To ask us to erase these records too, email hello@fettle.ie.
              </p>
            </CardContent>
          </Card>
        </div>

        <div className="mt-8 text-center text-sm text-muted-foreground">
          <p>
            Questions about deleting your account?{" "}
            <a href="mailto:hello@fettle.ie" className="text-primary hover:underline">
              Contact us
            </a>
          </p>
        </div>
      </main>
    </div>
  );
}
