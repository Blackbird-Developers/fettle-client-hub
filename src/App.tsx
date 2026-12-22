import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider } from "@/contexts/AuthContext";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { CustomerOnly } from "@/components/auth/CustomerOnly";
import { TherapistOnly } from "@/components/auth/TherapistOnly";
import { PaymentRedirectHandler } from "@/components/booking/PaymentRedirectHandler";
import { BundleFunnelResume } from "@/components/onboarding/BundleFunnelResume";
import { ReturnToResume } from "@/components/auth/ReturnToResume";
import Dashboard from "./pages/Dashboard";
import Sessions from "./pages/Sessions";
import Invoices from "./pages/Invoices";
import Profile from "./pages/Profile";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import NotFound from "./pages/NotFound";
import PrivacyPolicy from "./pages/PrivacyPolicy";
import DeleteAccount from "./pages/DeleteAccount";
import TermsConditions from "./pages/TermsConditions";
import Admin from "./pages/Admin";
import Packages from "./pages/Packages";
import Referrals from "./pages/Referrals";
import GetStarted from "./pages/GetStarted";
import HelpCenter from "./pages/HelpCenter";
import HelpArticle from "./pages/HelpArticle";
import Unsubscribe from "./pages/Unsubscribe";
import CheckIn from "./pages/CheckIn";
import SmsStop from "./pages/SmsStop";
import Feedback from "./pages/Feedback";
import Book from "./pages/Book";
import Therapist from "./pages/Therapist";

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <PaymentRedirectHandler />
          <BundleFunnelResume />
          <ReturnToResume />
          <Routes>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            {/* Customer pages. CustomerOnly sends admins to /admin instead. */}
            <Route path="/dashboard" element={<ProtectedRoute><CustomerOnly><Dashboard /></CustomerOnly></ProtectedRoute>} />
            <Route path="/sessions" element={<ProtectedRoute><CustomerOnly><Sessions /></CustomerOnly></ProtectedRoute>} />
            <Route path="/invoices" element={<ProtectedRoute><CustomerOnly><Invoices /></CustomerOnly></ProtectedRoute>} />
            <Route path="/profile" element={<ProtectedRoute><CustomerOnly><Profile /></CustomerOnly></ProtectedRoute>} />
            <Route path="/referrals" element={<ProtectedRoute><CustomerOnly><Referrals /></CustomerOnly></ProtectedRoute>} />
            {/* Psychiatry is no longer bookable in the hub; old links land on the dashboard. */}
            <Route path="/psychiatry" element={<Navigate to="/dashboard" replace />} />
            <Route path="/feedback" element={<ProtectedRoute><CustomerOnly><Feedback /></CustomerOnly></ProtectedRoute>} />
            <Route path="/book" element={<ProtectedRoute><CustomerOnly><Book /></CustomerOnly></ProtectedRoute>} />
            <Route path="/get-started" element={<ProtectedRoute><CustomerOnly><GetStarted /></CustomerOnly></ProtectedRoute>} />
            {/* Old Stripe Checkout return page (flow removed); keep old links working. */}
            <Route path="/booking-success" element={<Navigate to="/sessions" replace />} />
            <Route path="/therapist" element={<ProtectedRoute><TherapistOnly><Therapist /></TherapistOnly></ProtectedRoute>} />
            <Route path="/admin" element={<ProtectedRoute><Admin /></ProtectedRoute>} />
            <Route path="/admin/:section" element={<ProtectedRoute><Admin /></ProtectedRoute>} />
            <Route path="/admin/:section/:subsection" element={<ProtectedRoute><Admin /></ProtectedRoute>} />
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/privacy" element={<PrivacyPolicy />} />
            <Route path="/delete-account" element={<DeleteAccount />} />
            <Route path="/terms" element={<TermsConditions />} />
            <Route path="/unsubscribe" element={<Unsubscribe />} />
            <Route path="/check-in" element={<CheckIn />} />
            <Route path="/stop/:token" element={<SmsStop />} />
            <Route path="/packages" element={<CustomerOnly><Packages /></CustomerOnly>} />
            <Route path="/help" element={<CustomerOnly><HelpCenter /></CustomerOnly>} />
            <Route path="/help/:slug" element={<CustomerOnly><HelpArticle /></CustomerOnly>} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
