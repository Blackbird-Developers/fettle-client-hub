import { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { PhoneInput } from '@/components/PhoneInput';
import { emailError, phoneError } from '@/lib/contactValidation';
import { format, addMonths } from 'date-fns';
import { loadStripe } from '@stripe/stripe-js';
import { Elements } from '@stripe/react-stripe-js';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Calendar } from '@/components/ui/calendar';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import {
    useAcuityAppointmentTypes,
    useAcuityCalendars,
    useAcuityAvailability,
    useAcuityTimes,
    useAcuityAppointments,
    AcuityCalendar,
} from '@/hooks/useAcuity';
import {
    useNextAvailable,
    formatNextAvailable,
    resolveSlotCalendar,
    type NextAvailableSlot,
} from '@/hooks/useNextAvailable';
import {
    usePooledDates,
    usePooledTimes,
    pickPoolOwner,
    findFreeCalendar,
    usePrefetchCalendarDay,
    type PoolOwner,
} from '@/hooks/usePooledAvailability';
import { useActivePackages, useRefreshBundlesOnOpen } from '@/hooks/useUserPackages';
import { useReferrals } from '@/hooks/useReferrals';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { PaymentForm } from './PaymentForm';
import {
    Clock,
    Calendar as CalendarIcon,
    CreditCard,
    User,
    Users,
    RefreshCw,
    Loader2,
    CheckCircle,
    Gift,
    Star,
    ExternalLink,
    ArrowRight,
    Zap,
    Lock,
    FileText,
    AlertCircle,
    Mail,
    Ticket,
    Link2,
    ChevronDown,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { getPackageCategory } from '@/lib/packageCategory';
import {
    bundleProblem,
    couponProblem,
    shouldCheckAsBundle,
    supportMailto,
    type CodeProblem,
} from '@/lib/booking/codeProblem';
import { BUNDLE_CODE_HELP, balanceMessage, deductionMessage, notUsableReason } from '@/lib/bundles';
import { BundleCard } from '@/components/bundles/BundleCard';
import { normaliseBundleCode } from '@/hooks/useLinkBundleCode';
import {
    ASSESSMENTS,
    getAssessmentPriceOverride,
    getAssessmentDurationOverride,
    assessmentTherapistCalendarIds,
    isTherapistCalendar,
    type Assessment,
} from '@/lib/assessments';
import {
    PSYCHIATRY_CONSULTATION_TYPE_ID,
    PSYCHIATRY_LATER_STAGES,
    PSYCHIATRY_FREE_CALL_URL,
    PSYCHIATRY_REASONS,
    PSYCHIATRY_HEARD_ABOUT_OPTIONS,
    PSYCHIATRY_INTAKE_FIELD_IDS,
    PSYCHIATRY_NOTES_MAX_LENGTH,
    EMPTY_PSYCHIATRY_INTAKE,
    buildPsychiatryNotes,
    isAdultDateOfBirth,
    latestAdultDateOfBirth,
    type PsychiatryIntake,
} from '@/lib/psychiatry';
import { NextAvailableTypeHint } from './NextAvailableTypeHint';
import { Checkbox } from '@/components/ui/checkbox';
import { TherapistAvatar, toSlug } from '@/components/dashboard/MyTherapist';
import { useTherapistImages, type TherapistProfile } from '@/hooks/useTherapistImages';
import { paymentAttribution } from '@/lib/booking/funnel';
import { therapistSessions } from '@/lib/booking/clientTherapists';
import { AfterBookingInsurance } from '@/components/booking/AfterBookingInsurance';

// Initialize Stripe with debugging
const stripePublishableKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY as
    | string
    | undefined;
console.log('[Stripe Debug] Publishable key exists:', !!stripePublishableKey);
console.log(
    '[Stripe Debug] Publishable key prefix:',
    stripePublishableKey?.substring(0, 10) + '...'
);
const stripePromise = stripePublishableKey
    ? loadStripe(stripePublishableKey)
    : null;
console.log('[Stripe Debug] stripePromise created:', !!stripePromise);
export type SessionCategory =
    | 'individual'
    | 'couples'
    | 'youth'
    | 'assessment'
    | 'psychiatry';

interface BookingModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onBookingComplete?: () => void;
    preselectedCalendarId?: number;
    preselectedCalendarName?: string;
    sessionCategory?: SessionCategory;
    /** Preselect an appointment type and skip the type-selection step. */
    preselectedType?: number;
    /**
     * Preselect a specific slot (ISO datetime). When provided together with
     * preselectedType (and ideally preselectedCalendarId), the modal jumps
     * straight to the details/checkout step with everything preselected.
     */
    preselectedTimeISO?: string;
    /**
     * Skip choosing a therapist: the client picks a date and time from every
     * therapist's availability and is booked with one who is free then.
     * Ignored for assessments/psychiatry (already pooled) and when a
     * therapist is preselected.
     */
    autoAssignTherapist?: boolean;
}

type Step =
    | 'type'
    | 'pricing' // assessment-only: staged pricing for the chosen assessment
    | 'therapist'
    | 'date'
    | 'time'
    | 'details'
    | 'confirm'
    | 'payment'
    | 'success';

export function BookingModal({
    open,
    onOpenChange,
    onBookingComplete,
    preselectedCalendarId,
    preselectedCalendarName,
    sessionCategory = 'individual',
    preselectedType,
    preselectedTimeISO,
    autoAssignTherapist = false,
}: BookingModalProps) {
    const [step, setStep] = useState<Step>(
        preselectedCalendarId ? 'type' : 'type'
    );
    const [selectedType, setSelectedType] = useState<number | null>(null);
    // Assessment chosen on the first step of the assessment flow; its pricing
    // options render on the 'pricing' step.
    const [selectedAssessment, setSelectedAssessment] =
        useState<Assessment | null>(null);
    const [selectedCalendar, setSelectedCalendar] = useState<number | null>(
        preselectedCalendarId || null
    );
    const [selectedDate, setSelectedDate] = useState<Date | undefined>();
    const [viewingMonth, setViewingMonth] = useState<Date>(new Date()); // Track which month the calendar is showing
    const [selectedTime, setSelectedTime] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [ignorePreselectedTherapist, setIgnorePreselectedTherapist] =
        useState(false);
    // True when the therapist came from the "Book again with your therapist"
    // shortcut, so Back on the date step returns to the session types.
    const [bookedFromRebookShortcut, setBookedFromRebookShortcut] =
        useState(false);
    // Contact fields the client has left, so errors show after typing, not during.
    const [touched, setTouched] = useState<Record<string, boolean>>({});
    const touch = (key: string) => setTouched((t) => (t[key] ? t : { ...t, [key]: true }));
    const [formData, setFormData] = useState({
        firstName: '',
        lastName: '',
        email: '',
        phone: '',
        notes: '',
        partnerName: '',
    });

    // Intake form checkboxes (required by Acuity)
    const [intakeForm, setIntakeForm] = useState({
        over18: false,
        contactConsent: false,
        termsAccepted: false,
        youthConsentAcknowledged: false, // Required for Youth Therapy sessions
        emergencyAcknowledged: false, // Required for psychiatry: not an emergency service
    });

    // Clinical intake for psychiatry bookings (reason, DOB, GP, medication,
    // emergency contact), collected on the details step like fettle.ie.
    const [psychiatryIntake, setPsychiatryIntake] = useState<PsychiatryIntake>(
        EMPTY_PSYCHIATRY_INTAKE
    );

    // Payment state
    const [clientSecret, setClientSecret] = useState<string | null>(null);
    const [paymentIntentId, setPaymentIntentId] = useState<string | null>(null);
    const [paymentAmount, setPaymentAmount] = useState<number>(0);
    const [paymentLivemode, setPaymentLivemode] = useState<boolean | null>(
        null
    );
    const [bookingResult, setBookingResult] = useState<{
        appointment: any;
        receiptUrl?: string;
        /** Set when a bundle credit paid for the session. */
        bundle?: { balance: string };
    } | null>(null);
    const [couponCode, setCouponCode] = useState('');
    // A code the client typed that couldn't be used. While set, the confirm
    // step explains why and offers: try another code, pay, or contact us.
    const [codeProblem, setCodeProblem] = useState<CodeProblem | null>(null);
    // "Have a bundle? Add your code", above the payment choice.
    const [bundleCodeOpen, setBundleCodeOpen] = useState(false);
    const [bundleCode, setBundleCode] = useState('');
    const [isLinkingBundle, setIsLinkingBundle] = useState(false);
    // Which field the refused code came from, for "Try another code".
    const [codeProblemField, setCodeProblemField] = useState<'bundleCode' | 'couponCode'>('couponCode');
    const [usePackageCredits, setUsePackageCredits] = useState(false);
    const [applyReferralCredit, setApplyReferralCredit] = useState(false);
    const [selectedPackageId, setSelectedPackageId] = useState<string | null>(
        null
    );
    const [hasUserMadePaymentChoice, setHasUserMadePaymentChoice] = useState(false);

    const { toast } = useToast();
    const { profile, user } = useAuth();
    const { data: referralData } = useReferrals();
    const referralBalanceCents = referralData?.balance_cents ?? 0;
    const queryClient = useQueryClient();

    // Assessments and psychiatry are clinician-assigned, card-only bookings:
    // no therapist step, and no package credits, coupons or referral credit.
    const isClinicalCategory =
        sessionCategory === 'assessment' || sessionCategory === 'psychiatry';

    // No therapist step: the therapist is assigned from whoever is free at the
    // chosen time. Youth and couples types are one per therapist, so their
    // availability is pooled across types; individual types are pooled by
    // Acuity across the type's calendars.
    const autoAssign =
        autoAssignTherapist && !isClinicalCategory && !preselectedCalendarId;
    const poolsAcrossTypes =
        autoAssign &&
        (sessionCategory === 'couples' || sessionCategory === 'youth');
    // Assessments are always booked with a named therapist: availability is
    // pooled across the type's therapist calendars one calendar at a time
    // (never Acuity's type-wide pool, which also includes the Preliminary
    // Availability Calendar), and the slot's therapist is set before booking.
    const poolsAssessmentTherapists = sessionCategory === 'assessment';
    const usesOwnerPool = poolsAcrossTypes || poolsAssessmentTherapists;
    // Slot whose therapist is being looked up after the client picked it.
    const [assigningTime, setAssigningTime] = useState<string | null>(null);

    // Fetch user's active packages, re-checking Acuity for new bundles
    // (e.g. bought on fettle.ie while signed in) each time the modal opens.
    const { packages: activePackages, isLoading: packagesLoading } =
        useActivePackages();
    useRefreshBundlesOnOpen(open);

    // Only credits whose bundle category matches the session being booked may
    // be redeemed — a youth/couples bundle can't pay for an individual session
    // (and vice versa). Acuity enforces this on newer certificates via
    // appointmentTypeIDs, and book-with-package enforces it server-side, but we
    // also scope the UI so users are never offered credits they can't use.
    const categoryPackages = useMemo(
        () =>
            activePackages.filter((pkg) => {
                const category = getPackageCategory(pkg.package_id);
                if (category) return category === sessionCategory;
                // Bundles linked from a code (redeem-package-code) can carry
                // a product ID the hub doesn't know — clinic-issued
                // certificates. Acuity enforces their own appointment-type
                // restriction at booking time, so offer them for any therapy
                // session, never for assessments or psychiatry.
                return !isClinicalCategory;
            }),
        [activePackages, isClinicalCategory, sessionCategory]
    );
    // The client's other bundles, shown greyed out with the reason they can't
    // pay for this session rather than hidden.
    const otherBundles = useMemo(
        () =>
            activePackages
                .filter((pkg) => !categoryPackages.includes(pkg))
                .map((pkg) => ({ pkg, reason: notUsableReason(pkg, sessionCategory) })),
        [activePackages, categoryPackages, sessionCategory]
    );
    const categoryRemainingSessions = useMemo(
        () =>
            categoryPackages.reduce(
                (sum, pkg) => sum + pkg.remaining_sessions,
                0
            ),
        [categoryPackages]
    );

    // Auto-select package credits when user enters confirm step and has packages available
    // Only auto-select if user hasn't explicitly made a choice yet
    useEffect(() => {
        if (step === 'confirm' && categoryRemainingSessions > 0 && !packagesLoading && !hasUserMadePaymentChoice) {
            // Auto-select package credits as the default choice
            setUsePackageCredits(true);
            const firstPackage = categoryPackages[0];
            if (firstPackage) {
                setSelectedPackageId(firstPackage.id);
            }
        }
    }, [step, categoryRemainingSessions, packagesLoading, categoryPackages, hasUserMadePaymentChoice]);

    const { types, loading: typesLoading } = useAcuityAppointmentTypes();
    const { calendars, loading: calendarsLoading } = useAcuityCalendars();
    const { appointments } = useAcuityAppointments(profile?.email);
    const { images: therapistImages, profiles: therapistProfiles } = useTherapistImages();

    // Use viewingMonth for availability query - this updates when user navigates calendar
    const viewingMonthKey = format(viewingMonth, 'yyyy-MM');
    const selectedDateKey = selectedDate
        ? format(selectedDate, 'yyyy-MM-dd')
        : null;
    const { dates: typeDates, loading: typeDatesLoading } =
        useAcuityAvailability(
            usesOwnerPool ? null : selectedType,
            viewingMonthKey,
            autoAssign ? null : selectedCalendar
        );

    const { times: typeTimes, loading: typeTimesLoading } = useAcuityTimes(
        usesOwnerPool ? null : selectedType,
        selectedDateKey,
        autoAssign ? null : selectedCalendar
    );

    // Filter appointment types based on session category and whether we're
    // rebooking. Assessments don't use this list — the 'type' step renders the
    // curated ASSESSMENTS config instead.
    const filteredAppointmentTypes = useMemo(() => {
        if (preselectedCalendarName && !ignorePreselectedTherapist) {
            // When rebooking, show only session types for the specific therapist
            // Trim the name as some calendars (like Ken Gallagher) have trailing spaces from Acuity API
            const trimmedCalendarName = preselectedCalendarName.trim();
            const therapistFirstName = trimmedCalendarName.split(' ')[0];
            return types.filter((type) => {
                // The type must belong to this therapist's calendar. The name
                // match below allows first names only ("...with Ken"), which
                // on its own also matched other therapists sharing or starting
                // with that first name (three Emmas, Lisa/Linda, Paul/Paula).
                if (
                    preselectedCalendarId &&
                    !type.calendarIDs?.includes(preselectedCalendarId)
                ) {
                    return false;
                }
                const nameLower = type.name.toLowerCase();
                const therapistNameLower = therapistFirstName.toLowerCase();
                const fullNameLower = trimmedCalendarName.toLowerCase();

                switch (sessionCategory) {
                    case 'couples':
                        return (
                            nameLower.includes(
                                `couple's therapy session with ${therapistNameLower}`
                            ) ||
                            nameLower.includes(
                                `couple's therapy session with ${fullNameLower}`
                            )
                        );
                    case 'youth':
                        return (
                            nameLower.includes(
                                `youth therapy - individual session with ${therapistNameLower}`
                            ) ||
                            nameLower.includes(
                                `youth therapy - individual session with ${fullNameLower}`
                            )
                        );
                    default: // individual
                        return (
                            (nameLower.includes(
                                `individual session with ${therapistNameLower}`
                            ) ||
                                nameLower.includes(
                                    `individual session with ${fullNameLower}`
                                )) &&
                            !nameLower.includes('youth therapy')
                        );
                }
            });
        }

        // Filter by session category
        switch (sessionCategory) {
            case 'couples':
                return types.filter((type) =>
                    type.name.startsWith("Couple's Therapy Session")
                );
            case 'youth':
                return types.filter((type) =>
                    type.name.startsWith('Youth Therapy - Individual Session')
                );
            default: // individual
                return types.filter((type) =>
                    type.name.startsWith('Individual Therapy Session')
                );
        }
    }, [
        types,
        preselectedCalendarId,
        preselectedCalendarName,
        ignorePreselectedTherapist,
        sessionCategory,
    ]);

    // Youth/couples with auto-assign: every therapist's type in the category.
    // Assessments: the selected type on each of its therapist calendars.
    const poolOwners = useMemo<PoolOwner[]>(() => {
        if (poolsAssessmentTherapists) {
            const type = types.find((t) => t.id === selectedType);
            if (!type) return [];
            return assessmentTherapistCalendarIds(type.calendarIDs).map(
                (calendarId) => ({ typeId: type.id, calendarId })
            );
        }
        return poolsAcrossTypes
            ? filteredAppointmentTypes
                  .filter((type) => type.calendarIDs?.length)
                  .map((type) => ({
                      typeId: type.id,
                      calendarId: type.calendarIDs[0],
                  }))
            : [];
    }, [
        poolsAssessmentTherapists,
        poolsAcrossTypes,
        filteredAppointmentTypes,
        types,
        selectedType,
    ]);
    const pooledDates = usePooledDates(
        poolOwners,
        viewingMonthKey,
        open && usesOwnerPool
    );
    const pooledTimes = usePooledTimes(
        selectedDateKey ? pooledDates.ownersByDate[selectedDateKey] ?? [] : [],
        selectedDateKey,
        open && usesOwnerPool
    );

    const availableDates = useMemo(
        () =>
            usesOwnerPool
                ? Object.keys(pooledDates.ownersByDate).map((date) => ({ date }))
                : typeDates,
        [usesOwnerPool, pooledDates.ownersByDate, typeDates]
    );
    const datesLoading = usesOwnerPool
        ? pooledDates.loading
        : typeDatesLoading;
    const availableTimes = usesOwnerPool ? pooledTimes.times : typeTimes;
    const timesLoading = usesOwnerPool
        ? pooledTimes.loading
        : typeTimesLoading;

    // Get a human-readable label for the session category
    const getSessionCategoryLabel = () => {
        switch (sessionCategory) {
            case 'couples':
                return "Couples Therapy";
            case 'youth':
                return 'Youth Therapy';
            case 'assessment':
                return 'Assessment';
            case 'psychiatry':
                return 'Psychiatry';
            default:
                return 'Individual Therapy';
        }
    };

    // Helper to format the display name for clearer customer understanding
    const formatSessionDisplayName = (
        name: string,
        isTherapistSpecific: boolean = false
    ) => {
        // Assessment and psychiatry type names are already client-facing (e.g.
        // "OCD Assessment Screening") — show them verbatim, just trimmed (some
        // have trailing spaces in Acuity).
        if (isClinicalCategory) {
            return name.trim();
        }

        // For couples and youth sessions, show just the therapist name
        if (sessionCategory === 'couples' || sessionCategory === 'youth') {
            const therapistName = extractTherapistFromTypeName(name);
            if (therapistName) {
                return therapistName;
            }
        }

        if (isTherapistSpecific) {
            // For therapist-specific sessions, extract duration or session type info
            const durationMatch = name.match(/\((\d+)\s*min\)/i);
            if (durationMatch) {
                return `${durationMatch[1]} Minute Session`;
            }
            // Remove prefixes based on session category
            let cleaned = name;
            if (sessionCategory === 'couples') {
                cleaned = name
                    .replace(/Couple's Therapy Session with [^(]+/i, '')
                    .trim();
            } else if (sessionCategory === 'youth') {
                cleaned = name
                    .replace(
                        /Youth Therapy - Individual Session with [^(]+/i,
                        ''
                    )
                    .trim();
            } else {
                cleaned = name
                    .replace(/Individual Session with [^(]+/i, '')
                    .trim();
            }
            // Fall back to the full type name ("Individual Session with Emma
            // Keane") so the therapist is always visible on the card.
            return cleaned || name.trim();
        }

        // Extract the focus area from parentheses
        const match = name.match(/\(([^)]+)\)/);
        if (match) {
            return match[1];
        }

        // Remove common prefixes based on category
        if (sessionCategory === 'couples') {
            return (
                name.replace("Couple's Therapy Session", '').trim() ||
                'General Session'
            );
        } else if (sessionCategory === 'youth') {
            return (
                name.replace('Youth Therapy - Individual Session', '').trim() ||
                'General Session'
            );
        }
        return (
            name.replace('Individual Therapy Session', '').trim() ||
            'General Session'
        );
    };

    // Extract therapist name from couples/youth appointment type names
    const extractTherapistFromTypeName = (typeName: string): string | null => {
        // Match patterns like "Couple's Therapy Session with John Smith" or "Youth Therapy - Individual Session with Jane Doe"
        const couplesMatch = typeName.match(
            /Couple's Therapy Session with (.+?)(?:\s*\(|$)/i
        );
        if (couplesMatch) return couplesMatch[1].trim();

        const youthMatch = typeName.match(
            /Youth Therapy - Individual Session with (.+?)(?:\s*\(|$)/i
        );
        if (youthMatch) return youthMatch[1].trim();

        return null;
    };

    // Get the therapist name - either from calendar data or extracted from type name for couples/youth
    // Trim the name as some calendars (like Ken Gallagher) have trailing spaces from Acuity API
    const getTherapistDisplayName = (): string | null => {
        if (selectedCalendarData?.name) {
            return selectedCalendarData.name.trim();
        }
        if (
            selectedTypeData &&
            (sessionCategory === 'couples' || sessionCategory === 'youth')
        ) {
            return extractTherapistFromTypeName(selectedTypeData.name);
        }
        return null;
    };

    const selectedTypeData = types.find((t) => t.id === selectedType);

    // Individual with auto-assign: learn who is free on the chosen day while
    // the client looks at the times, so picking one is instant.
    usePrefetchCalendarDay(
        selectedType,
        selectedTypeData?.calendarIDs ?? [],
        selectedDateKey,
        open && autoAssign && !poolsAcrossTypes && step === 'time'
    );
    // Price shown and charged for the selected type. Assessments may override
    // the Acuity record's price to match what fettle.ie sells them for (e.g.
    // the addiction assessment is €140 while its Acuity type lists €89).
    const selectedTypePrice = selectedTypeData
        ? getAssessmentPriceOverride(selectedTypeData.id) ??
          selectedTypeData.price
        : undefined;
    // Displayed duration, likewise overridable to match the website's copy.
    const selectedTypeDuration = selectedTypeData
        ? getAssessmentDurationOverride(selectedTypeData.id) ??
          selectedTypeData.duration
        : undefined;
    const selectedCalendarData = calendars.find(
        (c) => c.id === selectedCalendar
    );

    // Get therapists that offer the selected service
    const availableTherapists = useMemo(() => {
        if (!selectedTypeData || !calendars.length) return [];

        const calendarIds = selectedTypeData.calendarIDs || [];
        return calendars.filter((calendar) =>
            calendarIds.includes(calendar.id)
        );
    }, [selectedTypeData, calendars]);

    // Get previous therapist from past appointments (therapist sessions
    // only, so a care call with the care team doesn't hide them)
    const previousTherapist = useMemo(() => {
        if (!appointments.length) return null;

        const sortedAppointments = therapistSessions(appointments)
            .sort(
                (a, b) =>
                    new Date(b.datetime).getTime() -
                    new Date(a.datetime).getTime()
            );

        if (sortedAppointments.length === 0) return null;

        const lastAppointment = sortedAppointments[0];
        return (
            calendars.find((c) => c.id === lastAppointment.calendarID) || null
        );
    }, [appointments, calendars]);

    // Therapists the client has seen before, most recent first, each paired
    // with their own "Individual Session with <name>" type. Shown at the top
    // of the individual session-type step so a returning client can rebook
    // without having to find their therapist under a topic.
    const rebookOptions = useMemo(() => {
        if (!appointments.length || !types.length) return [];
        const seen = new Set<number>();
        const options: { calendar: AcuityCalendar; typeId: number }[] = [];
        const sorted = therapistSessions(appointments)
            .sort(
                (a, b) =>
                    new Date(b.datetime).getTime() -
                    new Date(a.datetime).getTime()
            );
        for (const apt of sorted) {
            if (seen.has(apt.calendarID)) continue;
            seen.add(apt.calendarID);
            const calendar = calendars.find((c) => c.id === apt.calendarID);
            const type = types.find((t) => {
                const nameLower = t.name.toLowerCase();
                return (
                    nameLower.startsWith('individual session with') &&
                    !!t.calendarIDs?.includes(apt.calendarID)
                );
            });
            if (calendar && type) options.push({ calendar, typeId: type.id });
        }
        return options;
    }, [appointments, calendars, types]);

    const availableDateStrings = availableDates.map((d) => d.date);

    const isDateAvailable = (date: Date) => {
        const dateString = format(date, 'yyyy-MM-dd');
        return availableDateStrings.includes(dateString);
    };

    const handleBookWithPackage = async () => {
        if (
            !selectedType ||
            !selectedTime ||
            !selectedTypeData ||
            !selectedPackageId
        ) {
            return;
        }

        // Guard: partner name is required for couples sessions
        if (sessionCategory === 'couples' && !formData.partnerName.trim()) {
            toast({
                title: 'Partner name required',
                description: "Please go back to the details step and enter your partner's name.",
                variant: 'destructive',
            });
            return;
        }

        setIsSubmitting(true);
        try {
            // Build intake form fields based on session category
            const intakeFormFields = sessionCategory === 'youth'
                ? [
                    { id: 13686405, value: 'yes' }, // Youth Therapy consent acknowledgment
                    { id: 9292394, value: 'yes' },  // Contact consent
                    { id: 9292405, value: 'yes' },  // Terms accepted
                  ]
                : sessionCategory === 'couples'
                ? [
                    { id: 10466116, value: 'yes' },                    // Over 18 confirmation
                    { id: 9292394, value: 'yes' },                     // Contact consent
                    { id: 9292405, value: 'yes' },                     // Terms accepted
                    { id: 10104284, value: formData.partnerName },     // Partner's name & pronouns
                  ]
                : [
                    { id: 10466116, value: 'yes' }, // Over 18 confirmation
                    { id: 9292394, value: 'yes' },  // Contact consent
                    { id: 9292405, value: 'yes' },  // Terms accepted
                  ];

            const { data, error } = await supabase.functions.invoke(
                'book-with-package',
                {
                    body: {
                        packageId: selectedPackageId,
                        appointmentTypeID: selectedType,
                        datetime: selectedTime,
                        calendarID: selectedCalendar,
                        firstName: formData.firstName,
                        lastName: formData.lastName,
                        email: formData.email,
                        phone: formData.phone || undefined,
                        notes: formData.notes || undefined,
                        intakeFormFields,
                        // User's timezone for email formatting
                        timezone: profile?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
                    },
                }
            );

            if (error) throw error;
            if (data.error) throw new Error(data.error);

            // Invalidate packages query to refresh the counter
            queryClient.invalidateQueries({ queryKey: ['user-packages'] });

            const bundleUsed = activePackages.find((pkg) => pkg.id === selectedPackageId);
            const balance = balanceMessage(bundleUsed?.package_name, data.remainingSessions ?? 0);
            setBookingResult({
                appointment: data.appointment,
                bundle: { balance },
            });
            setStep('success');

            toast({
                title: 'Session Booked!',
                description: balance,
            });
        } catch (error) {
            console.error('Package booking error:', error);
            const errorMessage = error instanceof Error ? error.message : 'Failed to book session. Please contact hello@fettle.ie for support.';
            const isExpired = errorMessage.toLowerCase().includes('expired');
            const isNoSessions = errorMessage.toLowerCase().includes('no remaining');
            const isNotFound = errorMessage.toLowerCase().includes('couldn\'t find');
            const isAuth = errorMessage.toLowerCase().includes('sign in') || errorMessage.toLowerCase().includes('session has expired');

            let title = 'Booking Failed';
            if (isExpired) title = 'Package Expired';
            else if (isNoSessions) title = 'No Sessions Remaining';
            else if (isNotFound) title = 'Package Not Found';
            else if (isAuth) title = 'Authentication Required';

            toast({
                title,
                description: errorMessage,
                variant: 'destructive',
            });
        } finally {
            setIsSubmitting(false);
        }
    };

    // The "coupon" the client typed is (or may be) a session-bundle
    // certificate. Link it to the account and flip this booking over to a
    // package credit — the client has already paid for these sessions, so we
    // must not charge them again. If Acuity refuses it, keep the client on the
    // confirm step with the reason (see codeProblem) rather than charging them.
    // `couponRejected` is create-payment-intent's verdict on the same code, used
    // for the wording when it turns out to be a discount code after all.
    const handleBundleCodeDetected = async (code: string, couponRejected?: string | null) => {
        const categoryLabel: Record<string, string> = {
            individual: 'individual therapy',
            couples: 'couples therapy',
            youth: 'youth therapy',
            assessment: 'assessment',
            psychiatry: 'psychiatry',
        };
        try {
            const { data: link, error: linkError } = await supabase.functions.invoke(
                'redeem-package-code',
                { body: { code, appointmentTypeID: selectedType } }
            );
            if (linkError) {
                // Non-2xx (e.g. expired session at the gateway) — use the
                // function's own reason and message when there is one.
                let body: { reason?: string; message?: string } | null = null;
                try {
                    body = await (linkError as { context?: Response }).context?.json();
                } catch {
                    /* keep the default message */
                }
                setCodeProblem(
                    bundleProblem(code, {
                        reason: body?.reason || 'server_error',
                        message: body?.message || "We couldn't check this bundle code right now. Please try again, or email hello@fettle.ie.",
                    })
                );
                return;
            }
            if (!link?.ok) {
                setCodeProblem(bundleProblem(code, link, couponRejected));
                return;
            }

            // Refresh credits so the confirm step shows the linked bundle.
            await queryClient.invalidateQueries({ queryKey: ['user-packages'] });
            setCouponCode('');
            setHasUserMadePaymentChoice(true);

            const remaining: number = link.remainingSessions ?? 0;
            const sessionsText = `${remaining} session${remaining === 1 ? '' : 's'}`;

            if (link.applicable === false) {
                // Linked, but restricted to another session type (e.g. a youth
                // bundle typed on an individual booking). Keep this booking on
                // the confirm step and explain.
                setUsePackageCredits(false);
                setSelectedPackageId(null);
                const bundleFor = link.categoryLabel ? ` for ${link.categoryLabel}` : '';
                setCodeProblem({
                    code,
                    reason: 'not_applicable',
                    title: 'This bundle is for a different session type',
                    message: `We've linked it to your account: ${sessionsText} available${bundleFor}. It can't be used for this ${categoryLabel[sessionCategory] || ''} session. Go back and choose a matching session type to use it, or pay for this one.`,
                });
                return;
            }

            setUsePackageCredits(true);
            setSelectedPackageId(link.package?.id ?? null);
            toast({
                title: link.alreadyLinked ? 'Bundle found on your account' : 'Bundle linked to your account',
                description: `${sessionsText} available. Press "Book Session" to use one for this booking. No payment needed.`,
            });
        } catch {
            setCodeProblem(
                bundleProblem(code, {
                    reason: 'server_error',
                    message: "We couldn't check this bundle code. Please try again or email hello@fettle.ie.",
                })
            );
        }
    };

    // "Have a bundle? Add your code": same checks as a bundle code typed in
    // the discount field, without trying it as a discount first.
    const handleAddBundleCode = async () => {
        const code = normaliseBundleCode(bundleCode);
        if (!code || isLinkingBundle) return;
        setCodeProblem(null);
        setCodeProblemField('bundleCode');
        setIsLinkingBundle(true);
        try {
            await handleBundleCodeDetected(code);
            setBundleCode('');
        } finally {
            setIsLinkingBundle(false);
        }
    };

    // `skipCode`: the client chose "Pay for this session" after their code
    // was refused, so charge the full price without it.
    const handleProceedToPayment = async (options?: { skipCode?: boolean }) => {
        // If using package credits, book with package instead
        if (usePackageCredits && selectedPackageId) {
            return handleBookWithPackage();
        }
        setCodeProblem(null);
        setCodeProblemField('couponCode');
        const codeToSend = options?.skipCode ? '' : couponCode.trim();

        console.log('[Stripe Debug] handleProceedToPayment called');
        console.log('[Stripe Debug] selectedType:', selectedType);
        console.log('[Stripe Debug] selectedTime:', selectedTime);
        console.log('[Stripe Debug] selectedTypeData:', selectedTypeData);

        if (!selectedType || !selectedTime || !selectedTypeData) {
            console.log(
                '[Stripe Debug] Missing required data, returning early'
            );
            return;
        }

        // Assessments must be booked on a therapist's calendar, never left
        // for Acuity to assign (it could pick the Preliminary Availability
        // Calendar). create-payment-intent enforces this too.
        if (
            sessionCategory === 'assessment' &&
            !isTherapistCalendar(selectedCalendar)
        ) {
            toast({
                title: 'Please choose a time again',
                description:
                    "We couldn't match that time to one of our assessment therapists.",
                variant: 'destructive',
            });
            setSelectedTime(null);
            setStep('date');
            return;
        }

        // Verify we have all required data (same as filter.html)
        if (!formData.firstName || !formData.lastName || !formData.email) {
            toast({
                title: 'Incomplete Information',
                description: 'Please fill in all required fields',
                variant: 'destructive',
            });
            return;
        }

        setIsSubmitting(true);
        try {
            // Build intake form fields based on session category
            const intakeFormFields = sessionCategory === 'youth'
                ? [
                    { id: 13686405, value: 'yes' }, // Youth Therapy consent acknowledgment
                    { id: 9292394, value: 'yes' },  // Contact consent
                    { id: 9292405, value: 'yes' },  // Terms accepted
                  ]
                : sessionCategory === 'couples'
                ? [
                    { id: 10466116, value: 'yes' },                    // Over 18 confirmation
                    { id: 9292394, value: 'yes' },                     // Contact consent
                    { id: 9292405, value: 'yes' },                     // Terms accepted
                    { id: 10104284, value: formData.partnerName },     // Partner's name & pronouns
                  ]
                : sessionCategory === 'psychiatry'
                ? [
                    // The fields the fettle.ie psychiatry widget sends for this type
                    { id: PSYCHIATRY_INTAKE_FIELD_IDS.heardAbout, value: psychiatryIntake.heardAbout },
                    { id: PSYCHIATRY_INTAKE_FIELD_IDS.termsAccepted, value: 'yes' },
                  ]
                : [
                    { id: 10466116, value: 'yes' }, // Over 18 confirmation
                    { id: 9292394, value: 'yes' },  // Contact consent
                    { id: 9292405, value: 'yes' },  // Terms accepted
                  ];

            // Psychiatry passes its clinical intake to the psychiatrist in the
            // appointment notes, the same way the website's widget does.
            const bookingNotes =
                sessionCategory === 'psychiatry'
                    ? buildPsychiatryNotes(psychiatryIntake, formData.notes)
                    : formData.notes;

            const requestBody = {
                appointmentTypeID: selectedType,
                appointmentTypeName: selectedTypeData.name,
                appointmentTypePrice: selectedTypePrice,
                datetime: selectedTime,
                calendarID: selectedCalendar,
                calendarName: selectedCalendarData?.name?.trim(),
                firstName: formData.firstName,
                lastName: formData.lastName,
                email: formData.email,
                phone: formData.phone || undefined,
                notes: bookingNotes || undefined,
                // Acuity intake form fields (JSON stringified for Stripe metadata)
                intakeFormFields: JSON.stringify(intakeFormFields),
                // User's timezone for email formatting
                timezone: profile?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
                // Optional discount code (validated + applied server-side):
                // either a loyalty reward or a Stripe promotion code — see
                // create-payment-intent. Codes/referral credit are never sent
                // for assessments or psychiatry (the UI also hides both
                // options there).
                couponCode: isClinicalCategory
                    ? undefined
                    : codeToSend || undefined,
                // Apply referral credit (server reduces the charge / may fully cover)
                useReferralCredit: isClinicalCategory
                    ? false
                    : applyReferralCredit,
                // Campaign and funnel session, copied into the PaymentIntent metadata.
                attribution: paymentAttribution('hub_booking_modal'),
            };

            console.log(
                '[Stripe Debug] Calling create-payment-intent with:',
                requestBody
            );

            // Create PaymentIntent (embedded payment form - same as filter.html)
            const { data, error } = await supabase.functions.invoke(
                'create-payment-intent',
                {
                    body: requestBody,
                }
            );

            console.log('[Stripe Debug] Response data:', data);
            console.log('[Stripe Debug] Response error:', error);

            if (error) throw error;
            if (data.error) throw new Error(data.error);

            // Referral credit covers the whole price → no Stripe. Book via the
            // dedicated no-charge path and jump straight to success.
            if (data.fullyCovered) {
                const { data: bookData, error: bookError } = await supabase.functions.invoke(
                    'book-with-credit',
                    {
                        body: {
                            appointmentTypeID: selectedType,
                            appointmentTypeName: selectedTypeData.name,
                            appointmentTypePrice: selectedTypePrice,
                            datetime: selectedTime,
                            calendarID: selectedCalendar,
                            calendarName: selectedCalendarData?.name?.trim(),
                            firstName: formData.firstName,
                            lastName: formData.lastName,
                            email: formData.email,
                            phone: formData.phone || undefined,
                            notes: bookingNotes || undefined,
                            intakeFormFields: JSON.stringify(intakeFormFields),
                            timezone: profile?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
                        },
                    }
                );
                if (bookError) throw bookError;
                if (bookData.error) throw new Error(bookData.error);

                queryClient.invalidateQueries({ queryKey: ['referral-overview'] });
                setBookingResult({ appointment: bookData.appointment });
                setStep('success');
                toast({
                    title: 'Session Booked!',
                    description: `Fully covered by your €${(referralBalanceCents / 100).toFixed(0)} referral credit, so you pay €0.`,
                });
                return;
            }

            // The code is a session bundle, not a discount: no PaymentIntent
            // was created. Link it and switch to a package credit instead.
            if (data.packageCertificate?.code) {
                await handleBundleCodeDetected(data.packageCertificate.code);
                return;
            }

            // Surface the discount-code outcome before charging.
            if (codeToSend) {
                if (data.discountApplied) {
                    // Percentage codes report discountPercent; fixed-amount
                    // codes report only discountAmount (cents off).
                    const offLabel = data.discountPercent
                        ? `${data.discountPercent}% off`
                        : `€${((data.discountAmount || 0) / 100).toFixed(2)} off`;
                    toast({
                        title: `Coupon applied: ${offLabel}`,
                        description: `You're paying €${((data.amount || 0) / 100).toFixed(2)} instead of €${((data.originalAmount || 0) / 100).toFixed(2)}.`,
                    });
                } else if (data.couponRejected) {
                    // Never fall through to card payment on a refused code.
                    // Codes Stripe and the rewards didn't know may be bundles
                    // Acuity refused — ask redeem-package-code for the real
                    // reason (it also links the bundle if it is usable).
                    if (shouldCheckAsBundle(data.couponRejected)) {
                        await handleBundleCodeDetected(codeToSend, data.couponRejected);
                    } else {
                        setCodeProblem(couponProblem(codeToSend, data.couponRejected));
                    }
                    return;
                }
            }

            // Save clientSecret and other data (same as filter.html)
            if (data.clientSecret && data.paymentIntentId) {
                setClientSecret(data.clientSecret);
                setPaymentIntentId(data.paymentIntentId);
                setPaymentAmount(
                    data.amount ||
                        Math.round(parseFloat(selectedTypePrice || '0') * 100)
                );
                setPaymentLivemode(
                    data.livemode !== undefined ? data.livemode : null
                );

                console.log('[Stripe Debug] Payment data saved to state');
                console.log(
                    '[Stripe Debug] clientSecret:',
                    data.clientSecret ? 'Present' : 'Missing'
                );
                console.log(
                    '[Stripe Debug] paymentIntentId:',
                    data.paymentIntentId || 'Missing'
                );
                console.log('[Stripe Debug] amount:', data.amount);
                console.log('[Stripe Debug] livemode:', data.livemode);

                // Go to payment step (same as filter.html step 6)
                setStep('payment');
            } else {
                throw new Error('No clientSecret or paymentIntentId returned');
            }
        } catch (error) {
            console.error('[Stripe Debug] Error:', error);
            const errorMessage = error instanceof Error
                ? error.message
                : 'Failed to initialize payment. Please try again or contact hello@fettle.ie for support.';
            toast({
                title: 'Payment Setup Failed',
                description: errorMessage,
                variant: 'destructive',
            });
        } finally {
            setIsSubmitting(false);
        }
    };

    const handlePaymentSuccess = (result: {
        appointment: any;
        receiptUrl?: string;
    }) => {
        // Referral credit may have been redeemed during this payment — refresh it.
        queryClient.invalidateQueries({ queryKey: ['referral-overview'] });
        setBookingResult(result);
        setStep('success');
    };

    // Reset all wizard state back to a clean first-step session. Kept separate
    // from handleClose so we can also run it when the modal is (re)opened,
    // ensuring a fresh start even if a previous session was abandoned mid-flow.
    const resetWizardState = () => {
        setStep('type');
        setSelectedType(null);
        setSelectedAssessment(null);
        setSelectedCalendar(preselectedCalendarId || null);
        setSelectedDate(undefined);
        setViewingMonth(new Date()); // Reset calendar view to current month
        setSelectedTime(null);
        setFormData({
            firstName: '',
            lastName: '',
            email: '',
            phone: '',
            notes: '',
            partnerName: '',
        });
        setIntakeForm({
            over18: false,
            contactConsent: false,
            termsAccepted: false,
            youthConsentAcknowledged: false,
            emergencyAcknowledged: false,
        });
        setPsychiatryIntake(EMPTY_PSYCHIATRY_INTAKE);
        setClientSecret(null);
        setPaymentIntentId(null);
        setPaymentAmount(0);
        setPaymentLivemode(null);
        setBookingResult(null);
        setCouponCode('');
        setCodeProblem(null);
        setBundleCodeOpen(false);
        setBundleCode('');
        setCodeProblemField('couponCode');
        setUsePackageCredits(false);
        setApplyReferralCredit(false);
        setSelectedPackageId(null);
        setHasUserMadePaymentChoice(false);
        setIgnorePreselectedTherapist(false);
        setBookedFromRebookShortcut(false);
        setAssigningTime(null);
    };

    const handleClose = () => {
        resetWizardState();
        onOpenChange(false);

        if (bookingResult) {
            onBookingComplete?.();
        }
    };

    const handleBookWithAnotherTherapist = () => {
        setIgnorePreselectedTherapist(true);
        setSelectedCalendar(null);
    };

    // When a preselected therapist is provided and a type is selected, skip to date
    // For couples/youth sessions, the therapist is embedded in the type name, so extract calendar and skip to date
    const handleTypeSelection = (typeId: number) => {
        setSelectedType(typeId);
        setBookedFromRebookShortcut(false);

        // Assessments and psychiatry don't ask the client to choose a
        // clinician. For assessments the therapist is set when a time is
        // picked (see handlePickAutoAssignedSlot).
        if (isClinicalCategory) {
            setSelectedCalendar(null);
            setStep('date');
            return;
        }

        // The therapist is assigned once a time is picked.
        if (autoAssign) {
            setSelectedCalendar(null);
            setStep('date');
            return;
        }

        // For couples and youth sessions, therapist is part of the type name - extract calendar ID and skip to date
        if (sessionCategory === 'couples' || sessionCategory === 'youth') {
            const selectedTypeInfo = types.find((t) => t.id === typeId);
            // Get the first available calendar for this type (therapist is already specified in the type)
            if (selectedTypeInfo?.calendarIDs?.length) {
                setSelectedCalendar(selectedTypeInfo.calendarIDs[0]);
                setStep('date');
                return;
            }
        }

        setSelectedCalendar(preselectedCalendarId || null);
        if (preselectedCalendarId) {
            setStep('date');
        } else {
            setStep('therapist');
        }
    };

    const handleSelectTherapist = (calendarId: number) => {
        setSelectedCalendar(calendarId);
        setStep('date');
    };

    // "Book again with your therapist": book that therapist's own session
    // type on their calendar, skipping the topic and therapist steps.
    const showRebookShortcuts =
        sessionCategory === 'individual' &&
        !autoAssign &&
        !(preselectedCalendarName && !ignorePreselectedTherapist) &&
        rebookOptions.length > 0;

    const handleRebookTherapist = (typeId: number, calendarId: number) => {
        setSelectedType(typeId);
        setSelectedCalendar(calendarId);
        setBookedFromRebookShortcut(true);
        setStep('date');
    };

    // Initialise the wizard once per open. This guarantees a clean start every
    // time the modal is opened (fixing stale state when a previous session was
    // abandoned mid-flow) and applies any preselection from the "next
    // available" entry points.
    const initedForOpenRef = useRef(false);
    useLayoutEffect(() => {
        if (!open) {
            initedForOpenRef.current = false;
            return;
        }
        if (initedForOpenRef.current) return;

        // Preselection needs appointment-type/calendar data loaded; wait for it
        // (this effect re-runs when typesLoading flips).
        if (preselectedType && typesLoading) return;

        // Full slot preselected (type + exact time, ideally + calendar): jump
        // straight to the details/checkout step with everything filled in.
        if (preselectedType && preselectedTimeISO) {
            const d = new Date(preselectedTimeISO);
            setSelectedType(preselectedType);
            if (preselectedCalendarId) setSelectedCalendar(preselectedCalendarId);
            setSelectedDate(d);
            setViewingMonth(d);
            setSelectedTime(preselectedTimeISO);
            setStep('details');
        } else if (preselectedType) {
            // Type-only preselection: skip just the type-selection step.
            handleTypeSelection(preselectedType);
        } else if (poolsAcrossTypes) {
            // Youth/couples types are per therapist, so with auto-assign
            // there's nothing to choose before the date.
            resetWizardState();
            setStep('date');
        } else {
            // No preselection: ensure a clean wizard for this fresh session.
            resetWizardState();
        }

        initedForOpenRef.current = true;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        open,
        preselectedType,
        preselectedTimeISO,
        preselectedCalendarId,
        typesLoading,
    ]);

    // Earliest bookable slot for the currently selected type/therapist, shown as
    // a one-tap shortcut above the calendar on the date step.
    const { slot: earliestSlot } = useNextAvailable(sessionCategory, {
        enabled:
            open &&
            (step === 'date' || step === 'time') &&
            (poolsAcrossTypes || selectedType !== null),
        calendarId: autoAssign ? null : selectedCalendar,
        // Pooled youth/couples: search the whole category.
        typeFilter: poolsAcrossTypes ? undefined : (t) => t.id === selectedType,
    });

    // Auto-assign: book the picked slot with a therapist who is free then.
    // `owners` narrows the choice for pooled youth/couples slots.
    const handlePickAutoAssignedSlot = async (
        time: string,
        date: string,
        owners?: PoolOwner[]
    ) => {
        if (assigningTime) return;
        setAssigningTime(time);
        try {
            let assigned: PoolOwner | null = null;
            if (usesOwnerPool) {
                assigned = pickPoolOwner(owners ?? pooledTimes.ownersByTime[time]);
            } else if (selectedTypeData) {
                const calendarId = await findFreeCalendar(
                    queryClient,
                    selectedTypeData.id,
                    selectedTypeData.calendarIDs ?? [],
                    date,
                    time
                );
                if (calendarId) {
                    assigned = { typeId: selectedTypeData.id, calendarId };
                }
            }

            if (!assigned) {
                toast({
                    title: 'That time is no longer available',
                    description: 'It was just booked. Please choose another time.',
                    variant: 'destructive',
                });
                if (usesOwnerPool) pooledTimes.refetch();
                return;
            }

            const d = new Date(time);
            setSelectedType(assigned.typeId);
            setSelectedCalendar(assigned.calendarId);
            setSelectedDate(d);
            setViewingMonth(d);
            setSelectedTime(time);
            setStep('details');
        } finally {
            setAssigningTime(null);
        }
    };

    const handlePickEarliestSlot = () => {
        if (!earliestSlot) return;
        if (poolsAssessmentTherapists) {
            // The earliest assessment slot is found per therapist calendar,
            // so it already names the therapist (never the prelim calendar).
            if (!isTherapistCalendar(earliestSlot.calendarId)) return;
            handlePickAutoAssignedSlot(earliestSlot.time, earliestSlot.isoDate, [
                {
                    typeId: earliestSlot.appointmentTypeId,
                    calendarId: earliestSlot.calendarId!,
                },
            ]);
            return;
        }
        if (autoAssign) {
            handlePickAutoAssignedSlot(
                earliestSlot.time,
                earliestSlot.isoDate,
                poolsAcrossTypes && earliestSlot.calendarId
                    ? [
                          {
                              typeId: earliestSlot.appointmentTypeId,
                              calendarId: earliestSlot.calendarId,
                          },
                      ]
                    : undefined
            );
            return;
        }
        const d = new Date(earliestSlot.time);
        setSelectedDate(d);
        setViewingMonth(d);
        setSelectedTime(earliestSlot.time);
        setStep('details');
    };

    // Jump straight to a slot picked from an option card's "next available"
    // hint: select the type, resolve the owning therapist when needed (pooled
    // availability doesn't say which calendar a slot belongs to), and land on
    // the details step with date and time filled in.
    const handlePickTypeSlot = async (
        typeId: number,
        slot: NextAvailableSlot
    ) => {
        setSelectedType(typeId);

        let calendarId: number | null = slot.calendarId ?? null;
        let time = slot.time;
        if (sessionCategory === 'assessment') {
            // Assessment hints are found per therapist calendar, so the slot
            // names its therapist. Without one, let the client pick a time.
            if (!isTherapistCalendar(calendarId)) {
                setSelectedCalendar(null);
                setStep('date');
                return;
            }
        } else if (isClinicalCategory) {
            // Pooled booking — Acuity assigns the clinician.
            calendarId = null;
        } else if (
            !selectedCalendar &&
            (slot.candidateCalendarIds?.length ?? 0) > 1
        ) {
            const resolved = await resolveSlotCalendar(
                typeId,
                slot.candidateCalendarIds!,
                slot.isoDate
            );
            if (resolved) {
                calendarId = resolved.calendarId;
                time = resolved.time;
            }
        }
        setSelectedCalendar(calendarId);

        const d = new Date(time);
        setSelectedDate(d);
        setViewingMonth(d);
        setSelectedTime(time);
        setStep('details');
    };

    /** Format a tag string for display: "cbt" → "CBT", "anxiety" → "Anxiety" */
    const formatTag = (tag: string) => {
        const upper = tag.toUpperCase();
        if (['CBT', 'DBT', 'EMDR', 'ACT', 'LGBTQ+', 'ADHD', 'OCD', 'PTSD'].includes(upper)) return upper;
        return tag.charAt(0).toUpperCase() + tag.slice(1).toLowerCase();
    };

    /** Get accreditation display text */
    const getAccreditationText = (acc: string | null): string | null => {
        if (!acc) return null;
        const lower = acc.toLowerCase();
        if (lower.includes('iacpfull') || lower.includes('iacp full') || lower === 'iacpful') return 'IACP Accredited';
        if (lower.includes('iahippre') || lower.includes('iahip pre')) return 'IAHIP Pre-Accredited';
        if (lower.includes('iahipfull') || lower.includes('iahip full')) return 'IAHIP Accredited';
        if (lower.includes('icp') || lower === 'icp') return 'ICP Registered';
        if (lower.includes('iacp')) return 'IACP Member';
        if (lower.includes('iahip')) return 'IAHIP Member';
        if (acc.trim()) return acc.trim();
        return null;
    };

    const renderTherapistCard = (
        therapist: AcuityCalendar,
        isPrevious: boolean = false
    ) => {
        const tProfile = therapistProfiles.get(therapist.id);
        const imageUrl = therapistImages.get(therapist.id);
        const accreditationText = getAccreditationText(tProfile?.accreditation || null);
        const tags = (tProfile?.tags || []).slice(0, 3);
        const profileUrl = `https://fettle.ie/our-therapists/${toSlug(therapist.name)}`;

        return (
            <div
                key={therapist.id}
                className={cn(
                    'w-full p-4 rounded-xl border-2 text-left transition-all',
                    selectedCalendar === therapist.id
                        ? 'border-primary bg-primary/5'
                        : 'border-border'
                )}>
                <div className="flex items-start gap-3">
                    <TherapistAvatar
                        name={therapist.name}
                        calendarId={therapist.id}
                        imageUrl={imageUrl}
                        size="md"
                    />
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                            {isPrevious && (
                                <Star className="h-4 w-4 text-amber-500 fill-amber-500 shrink-0" />
                            )}
                            <h4 className="font-semibold text-foreground truncate">
                                {therapist.name}
                            </h4>
                            {isPrevious && (
                                <Badge variant="secondary" className="text-xs shrink-0">
                                    <RefreshCw className="h-3 w-3 mr-1" />
                                    Previous
                                </Badge>
                            )}
                        </div>
                        {accreditationText && (
                            <p className="text-xs text-primary font-medium mt-0.5">
                                {accreditationText}
                            </p>
                        )}
                        {tags.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-2">
                                {tags.map((tag) => (
                                    <span
                                        key={tag}
                                        className="inline-block text-[11px] px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                                        {formatTag(tag)}
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                {/* Action buttons */}
                <div className="flex gap-2 mt-3">
                    <Button
                        size="sm"
                        className="flex-1 gap-1.5"
                        onClick={() => handleSelectTherapist(therapist.id)}
                    >
                        Book Now
                        <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                        size="sm"
                        variant="outline"
                        className="flex-1 gap-1.5"
                        asChild
                    >
                        <a
                            href={profileUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <ExternalLink className="h-3.5 w-3.5" />
                            View Profile
                        </a>
                    </Button>
                </div>
            </div>
        );
    };

    const renderStep = () => {
        switch (step) {
            case 'type':
                // Show enhanced loading state when checking therapist availability
                if (
                    typesLoading &&
                    preselectedCalendarName &&
                    !ignorePreselectedTherapist
                ) {
                    return (
                        <div className="space-y-4 animate-fade-in">
                            <div className="flex items-center gap-3 p-4 rounded-xl bg-primary/5 border border-primary/10 animate-scale-in">
                                <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                                    <User className="h-5 w-5 text-primary" />
                                </div>
                                <div className="flex-1">
                                    <p className="font-medium text-foreground">
                                        {preselectedCalendarName}
                                    </p>
                                    <p className="text-sm text-muted-foreground">
                                        Checking availability...
                                    </p>
                                </div>
                                <Loader2 className="h-5 w-5 text-primary animate-spin" />
                            </div>
                            <div className="space-y-3">
                                {[1, 2, 3].map((i) => (
                                    <Skeleton
                                        key={i}
                                        className="h-20 w-full rounded-xl animate-fade-in"
                                        style={{
                                            animationDelay: `${i * 100}ms`,
                                            animationFillMode: 'backwards',
                                        }}
                                    />
                                ))}
                            </div>
                        </div>
                    );
                }

                // Assessment flow step 1: choose the assessment. The chosen
                // assessment's staged pricing renders on the 'pricing' step.
                // Partner-run assessments (ADHD/Autism) list last.
                if (sessionCategory === 'assessment') {
                    const nativeAssessments = ASSESSMENTS.filter(
                        (a) => !a.external
                    );
                    const partnerAssessments = ASSESSMENTS.filter(
                        (a) => a.external
                    );
                    const openPricing = (assessment: Assessment) => {
                        setSelectedAssessment(assessment);
                        setStep('pricing');
                    };
                    return (
                        <div className="space-y-4">
                            <p className="text-muted-foreground">
                                Select the assessment you'd like to book
                            </p>
                            {typesLoading ? (
                                <div className="space-y-3">
                                    {[1, 2, 3].map((i) => (
                                        <Skeleton
                                            key={i}
                                            className="h-20 w-full rounded-xl"
                                        />
                                    ))}
                                </div>
                            ) : (
                                <ScrollArea className="h-[340px] pr-4">
                                    <div className="space-y-3">
                                        {nativeAssessments.map((assessment) => {
                                            const screeningType = types.find(
                                                (t) =>
                                                    t.id ===
                                                    assessment.screeningTypeId
                                            );
                                            if (!screeningType) return null;

                                            return (
                                                <button
                                                    key={assessment.name}
                                                    onClick={() =>
                                                        openPricing(assessment)
                                                    }
                                                    className="w-full p-4 rounded-xl border-2 border-border text-left transition-all hover:border-primary/50 hover:bg-highlight">
                                                    <div className="flex justify-between items-start">
                                                        <div>
                                                            <h4 className="font-semibold text-foreground">
                                                                {assessment.name}
                                                            </h4>
                                                            <NextAvailableTypeHint
                                                                category="assessment"
                                                                typeId={
                                                                    screeningType.id
                                                                }
                                                                onPick={(slot) =>
                                                                    handlePickTypeSlot(
                                                                        screeningType.id,
                                                                        slot
                                                                    )
                                                                }
                                                            />
                                                        </div>
                                                        <div className="flex items-center gap-2 shrink-0 ml-4">
                                                            <p className="text-sm font-medium text-primary">
                                                                From €
                                                                {assessment.priceOverride ??
                                                                    screeningType.price}
                                                            </p>
                                                            <ArrowRight className="h-4 w-4 text-primary" />
                                                        </div>
                                                    </div>
                                                </button>
                                            );
                                        })}

                                        {partnerAssessments.length > 0 && (
                                            <div className="relative py-2">
                                                <div className="absolute inset-0 flex items-center">
                                                    <span className="w-full border-t" />
                                                </div>
                                                <div className="relative flex justify-center text-xs uppercase">
                                                    <span className="bg-background px-2 text-muted-foreground">
                                                        With our partners
                                                    </span>
                                                </div>
                                            </div>
                                        )}

                                        {partnerAssessments.map((assessment) => (
                                            <button
                                                key={assessment.name}
                                                onClick={() =>
                                                    openPricing(assessment)
                                                }
                                                className="w-full p-4 rounded-xl border-2 border-border text-left transition-all hover:border-primary/50 hover:bg-highlight">
                                                <div className="flex justify-between items-start">
                                                    <div>
                                                        <h4 className="font-semibold text-foreground">
                                                            {assessment.name}
                                                        </h4>
                                                        <p className="text-sm text-muted-foreground mt-0.5">
                                                            With our partner{' '}
                                                            {
                                                                assessment
                                                                    .external!
                                                                    .partner
                                                            }
                                                        </p>
                                                    </div>
                                                    <div className="flex items-center gap-2 shrink-0 ml-4">
                                                        {assessment
                                                            .partnerStages?.[0]
                                                            ?.price && (
                                                            <p className="text-sm font-medium text-primary">
                                                                From{' '}
                                                                {
                                                                    assessment
                                                                        .partnerStages[0]
                                                                        .price
                                                                }
                                                            </p>
                                                        )}
                                                        <ArrowRight className="h-4 w-4 text-primary" />
                                                    </div>
                                                </div>
                                            </button>
                                        ))}
                                    </div>
                                </ScrollArea>
                            )}
                        </div>
                    );
                }

                // Psychiatry flow step 1: the bookable initial consultation,
                // with the rest of the pathway shown for context. Follow-ups
                // and repeat prescriptions are arranged by the psychiatrist,
                // mirroring fettle.ie/psychiatry.
                if (sessionCategory === 'psychiatry') {
                    const consultationType = types.find(
                        (t) => t.id === PSYCHIATRY_CONSULTATION_TYPE_ID
                    );
                    return (
                        <div className="space-y-4">
                            <p className="text-muted-foreground">
                                A video consultation with a Medical
                                Council-registered psychiatrist, for adults 18+.
                            </p>
                            {typesLoading ? (
                                <Skeleton className="h-20 w-full rounded-xl" />
                            ) : consultationType ? (
                                <button
                                    onClick={() =>
                                        handleTypeSelection(consultationType.id)
                                    }
                                    className="w-full p-4 rounded-xl border-2 border-primary/30 bg-primary/5 text-left transition-all hover:border-primary hover:bg-primary/10">
                                    <div className="flex justify-between items-start">
                                        <div>
                                            <p className="font-semibold text-foreground">
                                                Initial consultation
                                            </p>
                                            <div className="flex items-center gap-1 text-sm text-muted-foreground mt-0.5">
                                                <Clock className="h-3.5 w-3.5" />
                                                {consultationType.duration} min
                                                · Video
                                            </div>
                                            <NextAvailableTypeHint
                                                category="psychiatry"
                                                typeId={consultationType.id}
                                                onPick={(slot) =>
                                                    handlePickTypeSlot(
                                                        consultationType.id,
                                                        slot
                                                    )
                                                }
                                            />
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0 ml-4">
                                            <p className="text-sm font-medium text-primary">
                                                €{consultationType.price}
                                            </p>
                                            <ArrowRight className="h-4 w-4 text-primary" />
                                        </div>
                                    </div>
                                </button>
                            ) : (
                                <div className="p-4 rounded-xl border border-border bg-muted/40 text-sm text-muted-foreground">
                                    Psychiatry consultations can't be booked
                                    online right now. Email{' '}
                                    <a
                                        href="mailto:hello@fettle.ie"
                                        className="text-primary hover:underline">
                                        hello@fettle.ie
                                    </a>{' '}
                                    and we'll arrange one for you.
                                </div>
                            )}

                            <div className="rounded-xl border border-border bg-muted/40 divide-y divide-border">
                                <p className="px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                                    After your consultation
                                </p>
                                {PSYCHIATRY_LATER_STAGES.map((stage) => (
                                    <div
                                        key={stage.label}
                                        className="flex justify-between items-start gap-4 px-4 py-3">
                                        <div className="flex items-start gap-2">
                                            <Lock className="h-3.5 w-3.5 mt-1 text-muted-foreground shrink-0" />
                                            <div>
                                                <p className="text-sm font-medium text-muted-foreground">
                                                    {stage.label}
                                                </p>
                                                <p className="text-xs text-muted-foreground mt-0.5">
                                                    {stage.note}
                                                </p>
                                            </div>
                                        </div>
                                        <p className="text-sm font-medium text-muted-foreground shrink-0">
                                            {stage.price}
                                        </p>
                                    </div>
                                ))}
                            </div>

                            <div className="flex items-start gap-2 rounded-xl border border-primary/20 bg-primary/5 p-3">
                                <FileText className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                                <p className="text-xs text-muted-foreground">
                                    No GP referral needed. Have your diagnosis
                                    report from your GP or psychologist ready.
                                    It's what your psychiatrist reviews with
                                    you.
                                </p>
                            </div>
                            <p className="text-sm text-muted-foreground text-center">
                                Not sure what you need?{' '}
                                <a
                                    href={PSYCHIATRY_FREE_CALL_URL}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-primary hover:underline">
                                    Book a free 20-minute call
                                </a>
                            </p>
                            <p className="text-xs text-muted-foreground text-center">
                                Not an emergency service. If you're in crisis,
                                call 112 or 999, or Samaritans on 116 123.
                            </p>
                        </div>
                    );
                }

                return (
                    <div className="space-y-4">
                        <p className="text-muted-foreground">
                            {preselectedCalendarName &&
                            !ignorePreselectedTherapist
                                ? `Select a session type to book with ${preselectedCalendarName}`
                                : sessionCategory === 'couples' ||
                                  sessionCategory === 'youth'
                                ? 'Select your therapist'
                                : "Select the type of session you'd like to book"}
                        </p>
                        {typesLoading ? (
                            <div className="space-y-3">
                                {[1, 2, 3].map((i) => (
                                    <Skeleton
                                        key={i}
                                        className="h-20 w-full rounded-xl"
                                    />
                                ))}
                            </div>
                        ) : filteredAppointmentTypes.length === 0 &&
                          preselectedCalendarName &&
                          !ignorePreselectedTherapist ? (
                            <div className="text-center py-8 space-y-4">
                                <div className="h-12 w-12 rounded-full bg-muted/50 flex items-center justify-center mx-auto">
                                    <CalendarIcon className="h-6 w-6 text-muted-foreground" />
                                </div>
                                <div>
                                    <p className="text-muted-foreground">
                                        No available session types found for{' '}
                                        {preselectedCalendarName}.
                                    </p>
                                    <p className="text-sm text-muted-foreground mt-1">
                                        This therapist may not have open
                                        availability right now.
                                    </p>
                                </div>
                                <Button
                                    variant="outline"
                                    onClick={handleBookWithAnotherTherapist}
                                    className="mt-2">
                                    Book with another therapist
                                </Button>
                            </div>
                        ) : (
                            <ScrollArea className="h-[300px] pr-4">
                                <div className="space-y-3">
                                    {showRebookShortcuts && (
                                        <>
                                            <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                                <Users className="h-4 w-4" />
                                                <span>
                                                    Book again with your
                                                    therapist
                                                </span>
                                            </div>
                                            {rebookOptions.map(
                                                ({ calendar, typeId }) => (
                                                    <button
                                                        key={calendar.id}
                                                        onClick={() =>
                                                            handleRebookTherapist(
                                                                typeId,
                                                                calendar.id
                                                            )
                                                        }
                                                        className="w-full p-3 rounded-xl border-2 border-primary/30 bg-primary/5 text-left transition-all hover:border-primary hover:bg-primary/10">
                                                        <div className="flex items-center gap-3">
                                                            <TherapistAvatar
                                                                name={
                                                                    calendar.name
                                                                }
                                                                calendarId={
                                                                    calendar.id
                                                                }
                                                                imageUrl={therapistImages.get(
                                                                    calendar.id
                                                                )}
                                                                size="sm"
                                                            />
                                                            <div className="flex-1 min-w-0">
                                                                <h4 className="font-semibold text-foreground truncate">
                                                                    {calendar.name.trim()}
                                                                </h4>
                                                                <p className="text-xs text-muted-foreground">
                                                                    Individual
                                                                    session
                                                                </p>
                                                            </div>
                                                            <ArrowRight className="h-4 w-4 text-primary shrink-0" />
                                                        </div>
                                                    </button>
                                                )
                                            )}
                                            <div className="relative py-2">
                                                <div className="absolute inset-0 flex items-center">
                                                    <span className="w-full border-t" />
                                                </div>
                                                <div className="relative flex justify-center text-xs uppercase">
                                                    <span className="bg-background px-2 text-muted-foreground">
                                                        Or choose a topic
                                                    </span>
                                                </div>
                                            </div>
                                        </>
                                    )}
                                    {filteredAppointmentTypes.map((type) => (
                                        <button
                                            key={type.id}
                                            onClick={() =>
                                                handleTypeSelection(type.id)
                                            }
                                            className={cn(
                                                'w-full p-4 rounded-xl border-2 text-left transition-all hover:border-primary/50 hover:bg-highlight',
                                                selectedType === type.id
                                                    ? 'border-primary bg-primary/5'
                                                    : 'border-border'
                                            )}>
                                            <div className="flex justify-between items-start">
                                                <div>
                                                    <h4 className="font-semibold text-foreground">
                                                        {formatSessionDisplayName(
                                                            type.name,
                                                            !!preselectedCalendarName &&
                                                                !ignorePreselectedTherapist
                                                        )}
                                                    </h4>
                                                    <NextAvailableTypeHint
                                                        category={
                                                            sessionCategory
                                                        }
                                                        typeId={type.id}
                                                        calendarId={
                                                            selectedCalendar
                                                        }
                                                        onPick={(slot) =>
                                                            handlePickTypeSlot(
                                                                type.id,
                                                                slot
                                                            )
                                                        }
                                                    />
                                                </div>
                                                <div className="text-right shrink-0 ml-4">
                                                    <div className="flex items-center gap-1 text-sm text-muted-foreground">
                                                        <Clock className="h-3.5 w-3.5" />
                                                        {type.duration} min
                                                    </div>
                                                    {type.price &&
                                                        type.price !== '0' && (
                                                            <p className="text-sm font-medium text-primary mt-1">
                                                                €{type.price}
                                                            </p>
                                                        )}
                                                </div>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            </ScrollArea>
                        )}
                    </div>
                );

            case 'pricing': {
                // Assessment flow step 2: staged pricing for the chosen
                // assessment. Only the stage-1 consultation is bookable in the
                // hub; later stages show the website's pricing with its
                // conditional notes. Partner assessments show their stages and
                // continue on the partner's site.
                if (!selectedAssessment) return null;
                const pricingScreeningType = selectedAssessment.screeningTypeId
                    ? types.find(
                          (t) => t.id === selectedAssessment.screeningTypeId
                      )
                    : undefined;
                return (
                    <div className="space-y-4">
                        <p className="text-muted-foreground">
                            {selectedAssessment.external
                                ? `Staged pricing with our partner ${selectedAssessment.external.partner}: you only pay for a stage when the clinical team confirms it's appropriate.`
                                : 'You start with an initial consultation. Later stages are arranged with the clinical team if recommended.'}
                        </p>
                        <div className="space-y-3">
                            {pricingScreeningType && (
                                <button
                                    onClick={() =>
                                        handleTypeSelection(
                                            pricingScreeningType.id
                                        )
                                    }
                                    className="w-full p-4 rounded-xl border-2 border-primary/30 bg-primary/5 text-left transition-all hover:border-primary hover:bg-primary/10">
                                    <div className="flex justify-between items-center">
                                        <div>
                                            <p className="font-medium text-foreground">
                                                {selectedAssessment.screeningLabel ??
                                                    'Initial Consultation'}
                                            </p>
                                            <div className="flex items-center gap-1 text-sm text-muted-foreground mt-0.5">
                                                <Clock className="h-3.5 w-3.5" />
                                                {selectedAssessment.durationOverride ??
                                                    pricingScreeningType.duration}{' '}
                                                min
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0 ml-4">
                                            <p className="text-sm font-medium text-primary">
                                                €
                                                {selectedAssessment.priceOverride ??
                                                    pricingScreeningType.price}
                                            </p>
                                            <ArrowRight className="h-4 w-4 text-primary" />
                                        </div>
                                    </div>
                                </button>
                            )}

                            {(selectedAssessment.lockedStages ?? []).map(
                                (stage) => (
                                    <div
                                        key={stage.label}
                                        className="w-full p-4 rounded-xl border border-border bg-muted/40">
                                        <div className="flex justify-between items-start">
                                            <div className="flex items-start gap-2">
                                                <Lock className="h-3.5 w-3.5 mt-1 text-muted-foreground shrink-0" />
                                                <div>
                                                    <p className="font-medium text-muted-foreground">
                                                        {stage.label}
                                                    </p>
                                                    <p className="text-xs text-muted-foreground mt-0.5">
                                                        {stage.note}
                                                    </p>
                                                </div>
                                            </div>
                                            <p className="text-sm font-medium text-muted-foreground shrink-0 ml-4">
                                                {stage.price}
                                            </p>
                                        </div>
                                    </div>
                                )
                            )}

                            {selectedAssessment.external && (
                                <>
                                    {(
                                        selectedAssessment.partnerStages ?? []
                                    ).map((stage) => (
                                        <div
                                            key={stage.label}
                                            className="w-full p-4 rounded-xl border border-border bg-muted/40">
                                            <div className="flex justify-between items-start">
                                                <div>
                                                    <p className="font-medium text-foreground">
                                                        {stage.label}
                                                    </p>
                                                    {stage.note && (
                                                        <p className="text-xs text-muted-foreground mt-0.5">
                                                            {stage.note}
                                                        </p>
                                                    )}
                                                </div>
                                                <p className="text-sm font-medium text-muted-foreground shrink-0 ml-4">
                                                    {stage.price}
                                                </p>
                                            </div>
                                        </div>
                                    ))}
                                    <Button asChild className="w-full gap-2">
                                        <a
                                            href={
                                                selectedAssessment.external.url
                                            }
                                            target="_blank"
                                            rel="noopener noreferrer">
                                            Continue with{' '}
                                            {
                                                selectedAssessment.external
                                                    .partner
                                            }
                                            <ExternalLink className="h-4 w-4" />
                                        </a>
                                    </Button>
                                </>
                            )}
                        </div>
                        <Button
                            variant="ghost"
                            onClick={() => setStep('type')}
                            className="w-full">
                            Back to assessments
                        </Button>
                    </div>
                );
            }

            case 'therapist':
                return (
                    <div className="space-y-4">
                        <p className="text-muted-foreground">
                            Choose your therapist for {selectedTypeData?.name}
                        </p>
                        {calendarsLoading ? (
                            <div className="space-y-3">
                                {[1, 2].map((i) => (
                                    <Skeleton key={i} className="h-20 w-full" />
                                ))}
                            </div>
                        ) : availableTherapists.length > 0 ? (
                            <ScrollArea className="h-[300px] pr-4">
                                <div className="space-y-3">
                                    {previousTherapist &&
                                        availableTherapists.some(
                                            (t) => t.id === previousTherapist.id
                                        ) && (
                                            <>
                                                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                                    <Users className="h-4 w-4" />
                                                    <span>
                                                        Rebook with your
                                                        previous therapist
                                                    </span>
                                                </div>
                                                {renderTherapistCard(
                                                    previousTherapist,
                                                    true
                                                )}
                                                <div className="relative py-2">
                                                    <div className="absolute inset-0 flex items-center">
                                                        <span className="w-full border-t" />
                                                    </div>
                                                    <div className="relative flex justify-center text-xs uppercase">
                                                        <span className="bg-background px-2 text-muted-foreground">
                                                            Or choose another
                                                        </span>
                                                    </div>
                                                </div>
                                            </>
                                        )}

                                    {availableTherapists
                                        .filter(
                                            (t) =>
                                                t.id !== previousTherapist?.id
                                        )
                                        .map((therapist) =>
                                            renderTherapistCard(therapist)
                                        )}
                                </div>
                            </ScrollArea>
                        ) : (
                            <p className="text-center text-muted-foreground py-8">
                                No therapists available for this session type
                            </p>
                        )}
                        <Button
                            variant="ghost"
                            onClick={() => setStep('type')}
                            className="w-full">
                            Back to session types
                        </Button>
                    </div>
                );

            case 'date': {
                const therapistName = autoAssign
                    ? null
                    : getTherapistDisplayName();
                return (
                    <div className="space-y-4">
                        <p className="text-muted-foreground">
                            Choose a date
                            {therapistName ? ` with ${therapistName}` : ''}
                        </p>
                        {autoAssign && (
                            <p className="flex items-start gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
                                <Users className="h-4 w-4 mt-0.5 shrink-0 text-primary" />
                                Pick any time that suits you and we'll book
                                you in with one of our accredited therapists
                                who is free then.
                            </p>
                        )}
                        {earliestSlot && !datesLoading && (
                            <button
                                type="button"
                                onClick={handlePickEarliestSlot}
                                disabled={!!assigningTime}
                                className="w-full flex items-center gap-2 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-left transition-colors hover:bg-primary/10">
                                <Zap className="h-4 w-4 text-primary shrink-0" />
                                <span className="flex-1 min-w-0">
                                    <span className="block text-xs font-medium uppercase tracking-wide text-primary">
                                        Earliest available
                                    </span>
                                    <span className="block text-sm font-medium text-card-foreground truncate">
                                        {formatNextAvailable(earliestSlot.time)}
                                    </span>
                                </span>
                                {assigningTime ? (
                                    <Loader2 className="h-4 w-4 animate-spin text-primary shrink-0" />
                                ) : (
                                    <ArrowRight className="h-4 w-4 text-primary shrink-0" />
                                )}
                            </button>
                        )}
                        <div className="flex justify-center">
                            {datesLoading ? (
                                <div className="flex flex-col items-center justify-center py-12 gap-3">
                                    <Loader2 className="h-8 w-8 animate-spin text-primary" />
                                    <p className="text-sm text-muted-foreground">
                                        Loading available dates...
                                    </p>
                                </div>
                            ) : (
                                <Calendar
                                    mode="single"
                                    selected={selectedDate}
                                    month={viewingMonth}
                                    onMonthChange={setViewingMonth}
                                    onSelect={(date) => {
                                        setSelectedDate(date);
                                        if (date) setStep('time');
                                    }}
                                    disabled={(date) => {
                                        const today = new Date();
                                        today.setHours(0, 0, 0, 0);
                                        return (
                                            date < today ||
                                            !isDateAvailable(date)
                                        );
                                    }}
                                    fromDate={new Date()}
                                    toDate={addMonths(new Date(), 3)}
                                    className="rounded-xl border pointer-events-auto"
                                />
                            )}
                        </div>
                        {/* Pooled youth/couples bookings start on this step. */}
                        {!poolsAcrossTypes && (
                            <Button
                                variant="ghost"
                                onClick={() =>
                                    setStep(
                                        sessionCategory === 'assessment'
                                            ? 'pricing'
                                            : autoAssign ||
                                              bookedFromRebookShortcut ||
                                              sessionCategory === 'couples' ||
                                              sessionCategory === 'youth' ||
                                              sessionCategory === 'psychiatry'
                                            ? 'type'
                                            : 'therapist'
                                    )
                                }
                                className="w-full">
                                {sessionCategory === 'assessment'
                                    ? 'Back to pricing options'
                                    : sessionCategory === 'psychiatry'
                                    ? 'Back to consultation details'
                                    : autoAssign ||
                                      bookedFromRebookShortcut ||
                                      sessionCategory === 'couples' ||
                                      sessionCategory === 'youth'
                                    ? 'Back to session types'
                                    : 'Back to therapist selection'}
                            </Button>
                        )}
                    </div>
                );
            }

            case 'time':
                return (
                    <div className="space-y-4">
                        <p className="text-muted-foreground">
                            Available times for{' '}
                            {selectedDate &&
                                format(selectedDate, 'EEEE d MMMM')}
                        </p>
                        {timesLoading ? (
                            <div className="grid grid-cols-3 gap-2">
                                {[1, 2, 3, 4, 5, 6].map((i) => (
                                    <Skeleton key={i} className="h-10 w-full" />
                                ))}
                            </div>
                        ) : availableTimes.length > 0 ? (
                            <>
                                <ScrollArea className="h-[250px]">
                                    <div className="grid grid-cols-3 gap-2 pr-4">
                                        {availableTimes.map((slot) => (
                                            <Button
                                                key={slot.time}
                                                variant={
                                                    selectedTime === slot.time ||
                                                    assigningTime === slot.time
                                                        ? 'default'
                                                        : 'outline'
                                                }
                                                disabled={!!assigningTime}
                                                onClick={() => {
                                                    if (
                                                        autoAssign ||
                                                        poolsAssessmentTherapists
                                                    ) {
                                                        if (selectedDateKey) {
                                                            handlePickAutoAssignedSlot(
                                                                slot.time,
                                                                selectedDateKey
                                                            );
                                                        }
                                                        return;
                                                    }
                                                    setSelectedTime(slot.time);
                                                    setStep('details');
                                                }}
                                                className="h-10">
                                                {assigningTime === slot.time ? (
                                                    <Loader2 className="h-4 w-4 animate-spin" />
                                                ) : (
                                                    format(
                                                        new Date(slot.time),
                                                        'h:mmaaa'
                                                    )
                                                )}
                                            </Button>
                                        ))}
                                    </div>
                                </ScrollArea>
                                {assigningTime && (
                                    <p className="text-center text-sm text-muted-foreground">
                                        Finding a therapist who is free at{' '}
                                        {format(new Date(assigningTime), 'h:mmaaa')}…
                                    </p>
                                )}
                            </>
                        ) : (
                            <p className="text-center text-muted-foreground py-8">
                                No available times for this date
                            </p>
                        )}
                        <Button
                            variant="ghost"
                            onClick={() => setStep('date')}
                            disabled={!!assigningTime}
                            className="w-full">
                            Back to calendar
                        </Button>
                    </div>
                );

            case 'details': {
                // For Youth Therapy, require youth consent instead of over18
                const allIntakeFieldsChecked = sessionCategory === 'youth'
                    ? intakeForm.youthConsentAcknowledged && intakeForm.contactConsent && intakeForm.termsAccepted
                    : sessionCategory === 'psychiatry'
                    ? intakeForm.over18 && intakeForm.emergencyAcknowledged && intakeForm.contactConsent && intakeForm.termsAccepted
                    : intakeForm.over18 && intakeForm.contactConsent && intakeForm.termsAccepted;
                const psychiatryNotesLength =
                    sessionCategory === 'psychiatry'
                        ? buildPsychiatryNotes(psychiatryIntake, formData.notes).length
                        : 0;
                const psychiatryNotesTooLong =
                    psychiatryNotesLength > PSYCHIATRY_NOTES_MAX_LENGTH;
                const psychiatryDobInvalid =
                    !!psychiatryIntake.dateOfBirth &&
                    !isAdultDateOfBirth(psychiatryIntake.dateOfBirth);
                const psychiatryDetailsIncomplete =
                    sessionCategory === 'psychiatry' &&
                    (!psychiatryIntake.reason ||
                        !isAdultDateOfBirth(psychiatryIntake.dateOfBirth) ||
                        !formData.phone.trim() ||
                        !psychiatryIntake.emergencyContactName.trim() ||
                        !psychiatryIntake.emergencyContactPhone.trim() ||
                        !!phoneError(psychiatryIntake.emergencyContactPhone) ||
                        !psychiatryIntake.heardAbout ||
                        psychiatryNotesTooLong);
                const emailProblem = formData.email.trim() ? emailError(formData.email) : undefined;
                const phoneProblem = phoneError(formData.phone);
                const emergencyPhoneProblem = phoneError(psychiatryIntake.emergencyContactPhone);
                const showEmailProblem = touched.email ? emailProblem : undefined;
                const showPhoneProblem = touched.phone ? phoneProblem : undefined;
                const showEmergencyPhoneProblem = touched.emergencyContactPhone ? emergencyPhoneProblem : undefined;
                const selectClassName =
                    'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2';
                return (
                    <div className="space-y-4">
                        <p className="text-muted-foreground">
                            Enter your details to complete the booking
                        </p>
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label htmlFor="firstName">First Name</Label>
                                <Input
                                    id="firstName"
                                    value={formData.firstName}
                                    onChange={(e) =>
                                        setFormData((prev) => ({
                                            ...prev,
                                            firstName: e.target.value,
                                        }))
                                    }
                                    placeholder="John"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="lastName">Last Name</Label>
                                <Input
                                    id="lastName"
                                    value={formData.lastName}
                                    onChange={(e) =>
                                        setFormData((prev) => ({
                                            ...prev,
                                            lastName: e.target.value,
                                        }))
                                    }
                                    placeholder="Doe"
                                />
                            </div>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="email">Email</Label>
                            <Input
                                id="email"
                                type="email"
                                value={formData.email}
                                onChange={(e) =>
                                    setFormData((prev) => ({
                                        ...prev,
                                        email: e.target.value,
                                    }))
                                }
                                placeholder="john@example.com"
                                onBlur={() => touch('email')}
                                aria-invalid={!!showEmailProblem}
                                aria-describedby={showEmailProblem ? 'email-error' : undefined}
                            />
                            {showEmailProblem && (
                                <p id="email-error" className="text-sm text-destructive">
                                    {showEmailProblem}
                                </p>
                            )}
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="phone">
                                {sessionCategory === 'psychiatry'
                                    ? 'Phone'
                                    : 'Phone (optional)'}
                            </Label>
                            <PhoneInput
                                id="phone"
                                value={formData.phone}
                                onChange={(phone) =>
                                    setFormData((prev) => ({ ...prev, phone }))
                                }
                                selectClassName={selectClassName}
                                inputClassName={selectClassName}
                                onBlur={() => touch('phone')}
                                invalid={!!showPhoneProblem}
                                describedBy={showPhoneProblem ? 'phone-error' : undefined}
                            />
                            {showPhoneProblem && (
                                <p id="phone-error" className="text-sm text-destructive">
                                    {showPhoneProblem}
                                </p>
                            )}
                        </div>
                        {sessionCategory === 'psychiatry' && (
                            <>
                                <div className="space-y-2">
                                    <Label htmlFor="psychiatryReason">
                                        What would you like help with?
                                    </Label>
                                    <select
                                        id="psychiatryReason"
                                        value={psychiatryIntake.reason}
                                        onChange={(e) =>
                                            setPsychiatryIntake((prev) => ({
                                                ...prev,
                                                reason: e.target.value,
                                            }))
                                        }
                                        className={selectClassName}>
                                        <option value="" disabled>
                                            Select a reason
                                        </option>
                                        {PSYCHIATRY_REASONS.map((reason) => (
                                            <option key={reason} value={reason}>
                                                {reason}
                                            </option>
                                        ))}
                                    </select>
                                    <p className="text-xs text-muted-foreground">
                                        Not sure what you need?{' '}
                                        <a
                                            href={PSYCHIATRY_FREE_CALL_URL}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-primary hover:underline">
                                            Book a free 20-minute call
                                        </a>{' '}
                                        instead.
                                    </p>
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="dateOfBirth">Date of birth</Label>
                                    <Input
                                        id="dateOfBirth"
                                        type="date"
                                        max={latestAdultDateOfBirth()}
                                        value={psychiatryIntake.dateOfBirth}
                                        onChange={(e) =>
                                            setPsychiatryIntake((prev) => ({
                                                ...prev,
                                                dateOfBirth: e.target.value,
                                            }))
                                        }
                                    />
                                    {psychiatryDobInvalid && (
                                        <p className="text-xs text-destructive">
                                            Our psychiatry service is for adults aged 18 and over.
                                        </p>
                                    )}
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="gp">
                                        Your GP (name &amp; practice, optional)
                                    </Label>
                                    <Input
                                        id="gp"
                                        maxLength={60}
                                        value={psychiatryIntake.gp}
                                        onChange={(e) =>
                                            setPsychiatryIntake((prev) => ({
                                                ...prev,
                                                gp: e.target.value,
                                            }))
                                        }
                                        placeholder="e.g. Dr Murphy, Main St Clinic"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="medication">
                                        Current medication (optional)
                                    </Label>
                                    <Textarea
                                        id="medication"
                                        rows={2}
                                        maxLength={160}
                                        value={psychiatryIntake.medication}
                                        onChange={(e) =>
                                            setPsychiatryIntake((prev) => ({
                                                ...prev,
                                                medication: e.target.value,
                                            }))
                                        }
                                        placeholder="Name and dose, if known"
                                    />
                                </div>
                                <div className="grid grid-cols-2 gap-4">
                                    <div className="space-y-2">
                                        <Label htmlFor="emergencyContactName">
                                            Emergency contact name
                                        </Label>
                                        <Input
                                            id="emergencyContactName"
                                            maxLength={60}
                                            value={psychiatryIntake.emergencyContactName}
                                            onChange={(e) =>
                                                setPsychiatryIntake((prev) => ({
                                                    ...prev,
                                                    emergencyContactName: e.target.value,
                                                }))
                                            }
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <Label htmlFor="emergencyContactPhone">
                                            Emergency contact phone
                                        </Label>
                                        <PhoneInput
                                            id="emergencyContactPhone"
                                            value={psychiatryIntake.emergencyContactPhone}
                                            onChange={(emergencyContactPhone) =>
                                                setPsychiatryIntake((prev) => ({
                                                    ...prev,
                                                    emergencyContactPhone,
                                                }))
                                            }
                                            selectClassName={selectClassName}
                                            inputClassName={selectClassName}
                                            onBlur={() => touch('emergencyContactPhone')}
                                            invalid={!!showEmergencyPhoneProblem}
                                            describedBy={showEmergencyPhoneProblem ? 'emergencyContactPhone-error' : undefined}
                                        />
                                        {showEmergencyPhoneProblem && (
                                            <p id="emergencyContactPhone-error" className="text-sm text-destructive">
                                                {showEmergencyPhoneProblem}
                                            </p>
                                        )}
                                    </div>
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="heardAbout">
                                        Where did you hear about Fettle?
                                    </Label>
                                    <select
                                        id="heardAbout"
                                        value={psychiatryIntake.heardAbout}
                                        onChange={(e) =>
                                            setPsychiatryIntake((prev) => ({
                                                ...prev,
                                                heardAbout: e.target.value,
                                            }))
                                        }
                                        className={selectClassName}>
                                        <option value="" disabled>
                                            Select an option
                                        </option>
                                        {PSYCHIATRY_HEARD_ABOUT_OPTIONS.map((option) => (
                                            <option key={option.value} value={option.value}>
                                                {option.label}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            </>
                        )}
                        {sessionCategory === 'couples' && (
                            <div className="space-y-2">
                                <Label htmlFor="partnerName">Partner's Name & Pronouns</Label>
                                <Input
                                    id="partnerName"
                                    value={formData.partnerName}
                                    onChange={(e) =>
                                        setFormData((prev) => ({
                                            ...prev,
                                            partnerName: e.target.value,
                                        }))
                                    }
                                    placeholder="e.g. Jane Doe (she/her)"
                                />
                            </div>
                        )}
                        <div className="space-y-2">
                            <Label htmlFor="notes">Notes (optional)</Label>
                            <Textarea
                                id="notes"
                                value={formData.notes}
                                onChange={(e) =>
                                    setFormData((prev) => ({
                                        ...prev,
                                        notes: e.target.value,
                                    }))
                                }
                                placeholder={
                                    sessionCategory === 'psychiatry'
                                        ? "Anything you'd like your psychiatrist to know before your consultation..."
                                        : sessionCategory === 'assessment'
                                        ? "Any information you'd like your clinician to know..."
                                        : "Any information you'd like your therapist to know..."
                                }
                                rows={3}
                            />
                            {psychiatryNotesTooLong && (
                                <p className="text-xs text-destructive">
                                    Your answers are too long to send (
                                    {psychiatryNotesLength}/{PSYCHIATRY_NOTES_MAX_LENGTH}{' '}
                                    characters). Please shorten your medication list or notes.
                                </p>
                            )}
                        </div>

                        {/* Required Intake Form Fields */}
                        <div className="space-y-3 pt-2 border-t">
                            <p className="text-sm font-medium text-foreground">Required Confirmations</p>

                            {/* Show Youth Therapy consent for youth sessions, Over 18 for others */}
                            {sessionCategory === 'youth' ? (
                                <div className="flex items-start space-x-3">
                                    <Checkbox
                                        id="youthConsentAcknowledged"
                                        checked={intakeForm.youthConsentAcknowledged}
                                        onCheckedChange={(checked) =>
                                            setIntakeForm((prev) => ({
                                                ...prev,
                                                youthConsentAcknowledged: checked === true,
                                            }))
                                        }
                                    />
                                    <Label
                                        htmlFor="youthConsentAcknowledged"
                                        className="text-sm leading-tight cursor-pointer">
                                        I acknowledge and agree that I have completed the mandatory consent form for Fettle Youth Therapy.
                                    </Label>
                                </div>
                            ) : (
                                <div className="flex items-start space-x-3">
                                    <Checkbox
                                        id="over18"
                                        checked={intakeForm.over18}
                                        onCheckedChange={(checked) =>
                                            setIntakeForm((prev) => ({
                                                ...prev,
                                                over18: checked === true,
                                            }))
                                        }
                                    />
                                    <Label
                                        htmlFor="over18"
                                        className="text-sm leading-tight cursor-pointer">
                                        This service is for over 18's only. Please tick the box to confirm you are over 18.
                                    </Label>
                                </div>
                            )}

                            {sessionCategory === 'psychiatry' && (
                                <div className="flex items-start space-x-3">
                                    <Checkbox
                                        id="emergencyAcknowledged"
                                        checked={intakeForm.emergencyAcknowledged}
                                        onCheckedChange={(checked) =>
                                            setIntakeForm((prev) => ({
                                                ...prev,
                                                emergencyAcknowledged: checked === true,
                                            }))
                                        }
                                    />
                                    <Label
                                        htmlFor="emergencyAcknowledged"
                                        className="text-sm leading-tight cursor-pointer">
                                        I understand this is not an emergency service. If I'm in crisis, I'll call 112 or 999, or Samaritans on 116 123.
                                    </Label>
                                </div>
                            )}

                            <div className="flex items-start space-x-3">
                                <Checkbox
                                    id="contactConsent"
                                    checked={intakeForm.contactConsent}
                                    onCheckedChange={(checked) =>
                                        setIntakeForm((prev) => ({
                                            ...prev,
                                            contactConsent: checked === true,
                                        }))
                                    }
                                />
                                <Label
                                    htmlFor="contactConsent"
                                    className="text-sm leading-tight cursor-pointer">
                                    I agree to be contacted by email and text message by Fettle. Texts are an essential method to send out your appointment log in details, and other relevant information to do with booking.
                                </Label>
                            </div>

                            <div className="flex items-start space-x-3">
                                <Checkbox
                                    id="termsAccepted"
                                    checked={intakeForm.termsAccepted}
                                    onCheckedChange={(checked) =>
                                        setIntakeForm((prev) => ({
                                            ...prev,
                                            termsAccepted: checked === true,
                                        }))
                                    }
                                />
                                <Label
                                    htmlFor="termsAccepted"
                                    className="text-sm leading-tight cursor-pointer">
                                    Do you accept our terms of use?{' '}
                                    <a
                                        href="https://www.fettle.ie/terms-of-use"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-primary hover:underline">
                                        View Terms & Conditions
                                    </a>
                                </Label>
                            </div>
                        </div>

                        <div className="flex gap-3">
                            <Button
                                variant="ghost"
                                onClick={() => setStep('time')}
                                className="flex-1">
                                Back
                            </Button>
                            <Button
                                onClick={() => setStep('confirm')}
                                className="flex-1"
                                disabled={
                                    !formData.firstName ||
                                    !formData.lastName ||
                                    !formData.email ||
                                    !!emailError(formData.email) ||
                                    !!phoneProblem ||
                                    !allIntakeFieldsChecked ||
                                    (sessionCategory === 'couples' && !formData.partnerName) ||
                                    psychiatryDetailsIncomplete
                                }>
                                Review Booking
                            </Button>
                        </div>
                    </div>
                );
            }

            case 'confirm': {
                // A refused code: shown under the field it was typed in.
                const codeProblemBox = codeProblem && (
                    <div
                        role="alert"
                        className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 space-y-3">
                        <div className="flex gap-3">
                            <AlertCircle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
                            <div className="space-y-1">
                                <p className="font-semibold text-foreground">
                                    {codeProblem.title}
                                </p>
                                <p className="text-sm text-muted-foreground">
                                    {codeProblem.message}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                    Code: <span className="font-mono">{codeProblem.code}</span>
                                </p>
                            </div>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    setCodeProblem(null);
                                    if (codeProblemField === 'bundleCode') {
                                        setBundleCode('');
                                    } else {
                                        setCouponCode('');
                                    }
                                    document.getElementById(codeProblemField)?.focus();
                                }}>
                                Try another code
                            </Button>
                            {/* With a credit already chosen there's nothing to pay. */}
                            {!usePackageCredits && (
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={isSubmitting}
                                    onClick={() => {
                                        setCouponCode('');
                                        handleProceedToPayment({ skipCode: true });
                                    }}>
                                    <CreditCard className="h-4 w-4" />
                                    Pay for this session
                                </Button>
                            )}
                            <Button asChild variant="ghost" size="sm">
                                <a href={supportMailto(codeProblem)}>
                                    <Mail className="h-4 w-4" />
                                    Email hello@fettle.ie
                                </a>
                            </Button>
                        </div>
                    </div>
                );
                return (
                    <div className="space-y-6">
                        <div className="bg-accent/50 rounded-xl p-4 space-y-3">
                            <div className="flex items-center gap-3">
                                <CalendarIcon className="h-5 w-5 text-primary" />
                                <div>
                                    <p className="font-medium">
                                        {selectedTypeData?.name}
                                    </p>
                                    <p className="text-sm text-muted-foreground">
                                        {selectedTypeDuration} minutes
                                        {sessionCategory === 'psychiatry' &&
                                            psychiatryIntake.reason &&
                                            ` · ${psychiatryIntake.reason}`}
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center gap-3">
                                <Users className="h-5 w-5 text-primary" />
                                <div>
                                    <p className="font-medium">
                                        {getTherapistDisplayName() ||
                                            (sessionCategory === 'psychiatry'
                                                ? 'Psychiatrist'
                                                : sessionCategory === 'assessment'
                                                ? 'Assessment clinician'
                                                : 'Your therapist')}
                                    </p>
                                    <p className="text-sm text-muted-foreground">
                                        {isClinicalCategory
                                            ? 'Assigned automatically'
                                            : 'Your therapist'}
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center gap-3">
                                <Clock className="h-5 w-5 text-primary" />
                                <div>
                                    <p className="font-medium">
                                        {selectedTime &&
                                            format(
                                                new Date(selectedTime),
                                                'EEEE d MMMM yyyy'
                                            )}
                                    </p>
                                    <p className="text-sm text-muted-foreground">
                                        {selectedTime &&
                                            format(
                                                new Date(selectedTime),
                                                'h:mmaaa'
                                            )}
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center gap-3">
                                <User className="h-5 w-5 text-primary" />
                                <div>
                                    <p className="font-medium">
                                        {formData.firstName} {formData.lastName}
                                    </p>
                                    <p className="text-sm text-muted-foreground">
                                        {formData.email}
                                    </p>
                                </div>
                            </div>
                        </div>

                        {/* Loading state for packages */}
                        {packagesLoading && (
                            <div className="flex items-center gap-3 p-4 rounded-xl border-2 border-border bg-accent/30">
                                <Loader2 className="h-5 w-5 animate-spin text-primary" />
                                <p className="text-sm text-muted-foreground">
                                    Checking for available session credits...
                                </p>
                            </div>
                        )}

                        {/* "Have a bundle? Add your code" — above the payment
                            choice, so a client who bought a bundle on
                            fettle.ie links it here rather than paying.
                            Bundles never cover assessments or psychiatry. */}
                        {!packagesLoading && !isClinicalCategory && (
                            <div className="rounded-xl border border-dashed border-border p-3 space-y-3">
                                <button
                                    type="button"
                                    onClick={() => setBundleCodeOpen((v) => !v)}
                                    aria-expanded={bundleCodeOpen}
                                    className="w-full flex items-center gap-2 text-left">
                                    <Ticket className="h-4 w-4 text-primary" />
                                    <span className="text-sm font-semibold text-foreground">
                                        Have a bundle? Add your code
                                    </span>
                                    <ChevronDown
                                        className={cn(
                                            'h-4 w-4 ml-auto text-muted-foreground transition-transform',
                                            bundleCodeOpen && 'rotate-180'
                                        )}
                                    />
                                </button>
                                {bundleCodeOpen && (
                                    <div className="space-y-2">
                                        <div className="flex gap-2">
                                            <Input
                                                id="bundleCode"
                                                aria-label="Bundle code"
                                                value={bundleCode}
                                                onChange={(e) => {
                                                    setBundleCode(e.target.value.toUpperCase());
                                                    setCodeProblem(null);
                                                }}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') {
                                                        e.preventDefault();
                                                        handleAddBundleCode();
                                                    }
                                                }}
                                                placeholder="e.g. 704E3907"
                                                className="uppercase"
                                                maxLength={32}
                                                autoComplete="off"
                                                disabled={isLinkingBundle}
                                            />
                                            <Button
                                                type="button"
                                                onClick={handleAddBundleCode}
                                                disabled={!bundleCode.trim() || isLinkingBundle || isSubmitting}
                                                className="gap-2 shrink-0">
                                                {isLinkingBundle ? (
                                                    <Loader2 className="h-4 w-4 animate-spin" />
                                                ) : (
                                                    <Link2 className="h-4 w-4" />
                                                )}
                                                Add code
                                            </Button>
                                        </div>
                                        <p className="text-xs text-muted-foreground">
                                            {BUNDLE_CODE_HELP}
                                        </p>
                                    </div>
                                )}
                                {codeProblemField === 'bundleCode' && codeProblemBox}
                            </div>
                        )}

                        {/* Package Credits Option - Show prominently when credits are available */}
                        {!packagesLoading && categoryRemainingSessions > 0 && (
                            <div className="space-y-3">
                                {/* Highlighted banner when user has credits */}
                                <div className="bg-success/10 border border-success/30 rounded-lg p-3 flex items-center gap-2">
                                    <Gift className="h-4 w-4 text-success" />
                                    <p className="text-sm text-success font-medium">
                                        You have {categoryRemainingSessions} session credit{categoryRemainingSessions !== 1 ? 's' : ''} available!
                                    </p>
                                </div>

                                <button
                                    type="button"
                                    onClick={() => {
                                        setUsePackageCredits(true);
                                        setHasUserMadePaymentChoice(true);
                                        // Auto-select first available matching-category package
                                        const firstPackage = categoryPackages[0];
                                        if (firstPackage) {
                                            setSelectedPackageId(
                                                firstPackage.id
                                            );
                                        }
                                    }}
                                    className={cn(
                                        'w-full p-4 rounded-xl border-2 text-left transition-all cursor-pointer',
                                        usePackageCredits
                                            ? 'border-success bg-success/5 ring-2 ring-success/20'
                                            : 'border-border hover:border-success/50 hover:bg-success/5'
                                    )}>
                                    <div className="flex items-center gap-3">
                                        <div className="p-2 rounded-lg bg-success/10">
                                            <Gift className="h-5 w-5 text-success" />
                                        </div>
                                        <div className="flex-1">
                                            <div className="flex items-center gap-2">
                                                <p className="font-semibold text-foreground">
                                                    Use Package Credit
                                                </p>
                                                <Badge className="bg-success/10 text-success border-success/20 text-xs">
                                                    {categoryRemainingSessions}{' '}
                                                    available
                                                </Badge>
                                            </div>
                                            <p className="text-sm text-muted-foreground">
                                                Book using your pre-purchased
                                                session credits - no payment needed
                                            </p>
                                        </div>
                                        {usePackageCredits && (
                                            <CheckCircle className="h-5 w-5 text-success" />
                                        )}
                                    </div>
                                </button>

                                {/* Which bundle the credit comes from. */}
                                {usePackageCredits && (
                                    <div className="space-y-2 pl-2 sm:pl-4">
                                        {categoryPackages.length > 1 && (
                                            <p className="text-xs font-medium text-muted-foreground">
                                                Choose which bundle to use
                                            </p>
                                        )}
                                        {categoryPackages.map((pkg) => (
                                            <BundleCard
                                                key={pkg.id}
                                                bundle={pkg}
                                                selected={selectedPackageId === pkg.id}
                                                onSelect={
                                                    categoryPackages.length > 1
                                                        ? () => setSelectedPackageId(pkg.id)
                                                        : undefined
                                                }
                                            />
                                        ))}
                                        {(() => {
                                            const chosen = categoryPackages.find((pkg) => pkg.id === selectedPackageId);
                                            return chosen ? (
                                                <p className="text-sm text-foreground bg-success/5 border border-success/20 rounded-lg p-3">
                                                    {deductionMessage(chosen)}
                                                </p>
                                            ) : null;
                                        })()}
                                    </div>
                                )}

                                <button
                                    type="button"
                                    onClick={() => {
                                        setUsePackageCredits(false);
                                        setSelectedPackageId(null);
                                        setHasUserMadePaymentChoice(true);
                                    }}
                                    className={cn(
                                        'w-full p-4 rounded-xl border-2 text-left transition-all cursor-pointer',
                                        !usePackageCredits
                                            ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
                                            : 'border-border hover:border-primary/50 hover:bg-primary/5'
                                    )}>
                                    <div className="flex items-center gap-3">
                                        <div className="p-2 rounded-lg bg-primary/10">
                                            <CreditCard className="h-5 w-5 text-primary" />
                                        </div>
                                        <div className="flex-1">
                                            <p className="font-semibold text-foreground">
                                                Pay €{selectedTypePrice}
                                            </p>
                                            <p className="text-sm text-muted-foreground">
                                                Pay for this individual session
                                            </p>
                                        </div>
                                        {!usePackageCredits && (
                                            <CheckCircle className="h-5 w-5 text-primary" />
                                        )}
                                    </div>
                                </button>
                            </div>
                        )}

                        {/* Bundles that can't pay for this session: say why
                            instead of hiding them. */}
                        {!packagesLoading && otherBundles.length > 0 && (
                            <div className="space-y-2">
                                <p className="text-xs font-medium text-muted-foreground">
                                    Can't be used for this session
                                </p>
                                {otherBundles.map(({ pkg, reason }) => (
                                    <BundleCard key={pkg.id} bundle={pkg} unusableReason={reason} />
                                ))}
                            </div>
                        )}

                        {/* Standard payment option when no packages (only show after packages have loaded) */}
                        {!packagesLoading &&
                            categoryRemainingSessions === 0 &&
                            selectedTypePrice &&
                            parseFloat(selectedTypePrice) > 0 && (
                                <div className="space-y-3">
                                    <div className="bg-primary/5 rounded-lg p-3 border border-primary/20">
                                        <div className="flex justify-between items-center">
                                            <span className="text-sm text-muted-foreground">
                                                {sessionCategory === 'assessment'
                                                    ? 'Assessment fee'
                                                    : sessionCategory === 'psychiatry'
                                                    ? 'Consultation fee'
                                                    : 'Session fee'}
                                            </span>
                                            <span className="text-lg font-bold text-primary">
                                                €{selectedTypePrice}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            )}

                        {/* Discount code - only show when paying. Accepts
                            loyalty rewards, Stripe promotion codes and Acuity
                            coupons. A session-bundle code typed here still
                            works (it's linked and booked as a package credit),
                            though bundles have their own field above.
                            Discounts and referral credits are therapy-session
                            perks, so neither is offered on assessment or
                            psychiatry bookings. */}
                        {!usePackageCredits &&
                            !isClinicalCategory &&
                            selectedTypeData?.price &&
                            parseFloat(selectedTypeData.price) > 0 && (
                                <div className="space-y-2">
                                    <Label htmlFor="couponCode">
                                        Discount code (optional)
                                    </Label>
                                    <Input
                                        id="couponCode"
                                        value={couponCode}
                                        onChange={(e) => {
                                            setCouponCode(
                                                e.target.value.toUpperCase()
                                            );
                                            setCodeProblem(null);
                                        }}
                                        placeholder="Enter a discount code"
                                        className="uppercase"
                                    />
                                </div>
                            )}

                        {/* A refused discount code: say why and let the client
                            choose what to do — never move them to payment silently. */}
                        {codeProblemField === 'couponCode' && !usePackageCredits && codeProblemBox}

                        {/* Referral credit - only when paying by card and you have credit */}
                        {!usePackageCredits &&
                            !isClinicalCategory &&
                            selectedTypeData?.price &&
                            parseFloat(selectedTypeData.price) > 0 &&
                            referralBalanceCents > 0 && (() => {
                                const priceCents = Math.round(parseFloat(selectedTypeData.price) * 100);
                                const newTotal = Math.max(priceCents - referralBalanceCents, 0);
                                return (
                                    <button
                                        type="button"
                                        onClick={() => setApplyReferralCredit((v) => !v)}
                                        className={cn(
                                            'w-full p-4 rounded-xl border-2 text-left transition-all',
                                            applyReferralCredit
                                                ? 'border-success bg-success/5 ring-2 ring-success/20'
                                                : 'border-border hover:border-success/50 hover:bg-success/5'
                                        )}>
                                        <div className="flex items-center gap-3">
                                            <Checkbox
                                                checked={applyReferralCredit}
                                                className="pointer-events-none"
                                            />
                                            <div className="p-2 rounded-lg bg-success/10">
                                                <Gift className="h-5 w-5 text-success" />
                                            </div>
                                            <div className="flex-1">
                                                <p className="font-semibold text-foreground">
                                                    Apply €{(referralBalanceCents / 100).toFixed(0)} referral credit
                                                </p>
                                                <p className="text-sm text-muted-foreground">
                                                    {applyReferralCredit
                                                        ? newTotal === 0
                                                            ? 'Covers the full price, so you pay €0'
                                                            : `You'll pay €${(newTotal / 100).toFixed(2)} instead of €${selectedTypeData.price}`
                                                        : 'Use your credit to reduce the price'}
                                                </p>
                                            </div>
                                        </div>
                                    </button>
                                );
                            })()}

                        <div className="flex gap-3">
                            <Button
                                variant="ghost"
                                onClick={() => setStep('details')}
                                className="flex-1">
                                Back
                            </Button>
                            <Button
                                onClick={() => handleProceedToPayment()}
                                className="flex-1 gap-2"
                                disabled={isSubmitting}>
                                {isSubmitting ? (
                                    <>
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                        {usePackageCredits
                                            ? 'Booking...'
                                            : 'Processing...'}
                                    </>
                                ) : usePackageCredits ? (
                                    <>
                                        <Gift className="h-4 w-4" />
                                        Book Session
                                    </>
                                ) : (
                                    <>
                                        <CreditCard className="h-4 w-4" />
                                        Continue to Payment
                                    </>
                                )}
                            </Button>
                        </div>
                    </div>
                );
            }

            case 'payment': {
                console.log('[Stripe Debug] Rendering payment step');
                console.log(
                    '[Stripe Debug] clientSecret exists:',
                    !!clientSecret
                );
                console.log('[Stripe Debug] paymentIntentId:', paymentIntentId);
                console.log(
                    '[Stripe Debug] stripePromise exists:',
                    !!stripePromise
                );
                console.log('[Stripe Debug] paymentAmount:', paymentAmount);
                console.log('[Stripe Debug] paymentLivemode:', paymentLivemode);

                if (!clientSecret || !paymentIntentId) {
                    console.log(
                        '[Stripe Debug] Missing clientSecret or paymentIntentId, returning null'
                    );
                    return null;
                }

                if (!stripePromise) {
                    console.log(
                        '[Stripe Debug] No stripePromise - missing publishable key'
                    );
                    return (
                        <div className="space-y-4">
                            <p className="text-sm text-destructive">
                                Payments are not configured: missing Stripe
                                publishable key.
                            </p>
                            <Button
                                variant="ghost"
                                onClick={() => setStep('confirm')}
                                className="w-full">
                                Back
                            </Button>
                        </div>
                    );
                }

                const publishableMode = stripePublishableKey?.startsWith(
                    'pk_live_'
                )
                    ? 'live'
                    : stripePublishableKey?.startsWith('pk_test_')
                    ? 'test'
                    : 'unknown';

                const intentMode =
                    paymentLivemode === null
                        ? 'unknown'
                        : paymentLivemode
                        ? 'live'
                        : 'test';
                const modeMismatch =
                    publishableMode !== 'unknown' &&
                    intentMode !== 'unknown' &&
                    publishableMode !== intentMode;

                console.log('[Stripe Debug] publishableMode:', publishableMode);
                console.log('[Stripe Debug] intentMode:', intentMode);
                console.log('[Stripe Debug] modeMismatch:', modeMismatch);

                if (modeMismatch) {
                    console.log('[Stripe Debug] Mode mismatch detected!');
                    return (
                        <div className="space-y-4">
                            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4">
                                <p className="font-medium text-destructive">
                                    Stripe keys mismatch
                                </p>
                                <p className="mt-1 text-sm text-muted-foreground">
                                    Your frontend is using{' '}
                                    <span className="font-medium">
                                        {publishableMode}
                                    </span>{' '}
                                    publishable key, but the payment was created
                                    in{' '}
                                    <span className="font-medium">
                                        {intentMode}
                                    </span>{' '}
                                    mode. Update your backend Stripe secret key
                                    to the same mode (test vs live).
                                </p>
                            </div>
                            <Button
                                variant="ghost"
                                onClick={() => setStep('confirm')}
                                className="w-full">
                                Back
                            </Button>
                        </div>
                    );
                }

                console.log(
                    '[Stripe Debug] Rendering Elements with clientSecret'
                );
                return (
                    <Elements
                        stripe={stripePromise}
                        options={{
                            clientSecret,
                            appearance: {
                                theme: 'stripe',
                                variables: {
                                    colorPrimary: '#7c3aed',
                                    borderRadius: '8px',
                                },
                            },
                        }}>
                        <PaymentForm
                            clientSecret={clientSecret}
                            stripePromise={stripePromise}
                            paymentIntentId={paymentIntentId}
                            amount={paymentAmount}
                            onSuccess={handlePaymentSuccess}
                            onBack={() => setStep('confirm')}
                        />
                    </Elements>
                );
            }

            case 'success':
                return (
                    <div className="flex flex-col items-center justify-center py-6 space-y-6">
                        <div className="h-20 w-20 rounded-full bg-green-100 flex items-center justify-center">
                            <CheckCircle className="h-10 w-10 text-green-600" />
                        </div>
                        <div className="text-center space-y-2">
                            <h3 className="font-semibold text-xl">
                                Booking Confirmed!
                            </h3>
                            <p className="text-muted-foreground">
                                {sessionCategory === 'assessment'
                                    ? 'Your assessment has been booked successfully.'
                                    : sessionCategory === 'psychiatry'
                                    ? 'Your psychiatry consultation has been booked. Have your diagnosis report and a list of your current medications ready.'
                                    : 'Your session has been booked successfully.'}
                            </p>
                        </div>

                        {bookingResult?.appointment && (
                            <div className="bg-accent/50 rounded-xl p-4 w-full space-y-2">
                                <p className="font-medium">
                                    {bookingResult.appointment.type}
                                </p>
                                {bookingResult.appointment.therapist && (
                                    <p className="text-sm text-muted-foreground">
                                        with{' '}
                                        {bookingResult.appointment.therapist}
                                    </p>
                                )}
                                <p className="text-sm text-muted-foreground">
                                    {new Date(
                                        bookingResult.appointment.datetime
                                    ).toLocaleString('en-IE', {
                                        weekday: 'long',
                                        year: 'numeric',
                                        month: 'long',
                                        day: 'numeric',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                    })}
                                </p>
                            </div>
                        )}

                        {bookingResult?.bundle && (
                            <div className="bg-success/10 border border-success/30 rounded-xl p-4 w-full flex gap-3">
                                <Gift className="h-5 w-5 text-success shrink-0 mt-0.5" />
                                <div className="space-y-1">
                                    <p className="font-medium text-foreground">
                                        Paid with 1 bundle credit
                                    </p>
                                    <p className="text-sm text-muted-foreground">
                                        {bookingResult.bundle.balance}
                                    </p>
                                </div>
                            </div>
                        )}

                        <AfterBookingInsurance onNavigate={handleClose} />

                        <p className="text-sm text-muted-foreground text-center">
                            A confirmation email has been sent to{' '}
                            {formData.email}
                        </p>

                        <Button onClick={handleClose} className="w-full">
                            Done
                        </Button>
                    </div>
                );
        }
    };

    const getStepTitle = () => {
        const categoryLabel = getSessionCategoryLabel();
        switch (step) {
            case 'type':
                return sessionCategory === 'assessment'
                    ? 'Book an Assessment'
                    : sessionCategory === 'psychiatry'
                    ? 'Book a Psychiatry Consultation'
                    : sessionCategory === 'couples' ||
                      sessionCategory === 'youth'
                    ? `${categoryLabel} - Choose Therapist`
                    : `${categoryLabel} - Choose Session`;
            case 'pricing':
                return selectedAssessment?.name ?? 'Pricing Options';
            case 'therapist':
                return 'Choose Your Therapist';
            case 'date':
                return 'Select Date';
            case 'time':
                return 'Select Time';
            case 'details':
                return 'Your Details';
            case 'confirm':
                return 'Confirm Booking';
            case 'payment':
                return 'Payment';
            case 'success':
                return 'Booking Complete';
        }
    };

    // Progress indicator steps (excluding success which is the final state).
    // Assessments visit a pricing step instead of the therapist step, and
    // psychiatry skips it entirely (both have pooled availability).
    const progressSteps =
        autoAssign
            ? [
                  // Auto-assign has no therapist step; pooled youth/couples
                  // bookings have no type step either.
                  ...(poolsAcrossTypes ? [] : [{ key: 'type', label: 'Type' }]),
                  { key: 'date', label: 'Date' },
                  { key: 'time', label: 'Time' },
                  { key: 'details', label: 'Details' },
                  { key: 'confirm', label: 'Confirm' },
                  { key: 'payment', label: 'Payment' },
              ]
            : sessionCategory === 'psychiatry'
            ? [
                  { key: 'type', label: 'Consultation' },
                  { key: 'date', label: 'Date' },
                  { key: 'time', label: 'Time' },
                  { key: 'details', label: 'Details' },
                  { key: 'confirm', label: 'Confirm' },
                  { key: 'payment', label: 'Payment' },
              ]
            : sessionCategory === 'assessment'
            ? [
                  { key: 'type', label: 'Assessment' },
                  { key: 'pricing', label: 'Pricing' },
                  { key: 'date', label: 'Date' },
                  { key: 'time', label: 'Time' },
                  { key: 'details', label: 'Details' },
                  { key: 'confirm', label: 'Confirm' },
                  { key: 'payment', label: 'Payment' },
              ]
            : [
                  { key: 'type', label: 'Type' },
                  { key: 'therapist', label: 'Therapist' },
                  { key: 'date', label: 'Date' },
                  { key: 'time', label: 'Time' },
                  { key: 'details', label: 'Details' },
                  { key: 'confirm', label: 'Confirm' },
                  { key: 'payment', label: 'Payment' },
              ];

    const currentStepIndex = progressSteps.findIndex((s) => s.key === step);
    const isSuccessStep = step === 'success';

    return (
        <Dialog
            open={open}
            onOpenChange={(newOpen) => {
                if (!newOpen && (step === 'payment' || isSubmitting)) {
                    // Prevent closing during payment or while booking is being submitted
                    return;
                }
                if (step === 'success') {
                    handleClose();
                } else {
                    onOpenChange(newOpen);
                }
            }}>
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>{getStepTitle()}</DialogTitle>
                </DialogHeader>

                {/* Progress Indicator */}
                {!isSuccessStep && (
                    <div className="flex items-center justify-center gap-1.5 pb-2">
                        {progressSteps.map((s, index) => (
                            <div
                                key={s.key}
                                className={cn(
                                    'h-1.5 rounded-full transition-all duration-300',
                                    index <= currentStepIndex
                                        ? 'bg-primary w-6'
                                        : 'bg-muted w-4'
                                )}
                                title={s.label}
                            />
                        ))}
                    </div>
                )}

                {renderStep()}
            </DialogContent>
        </Dialog>
    );
}
