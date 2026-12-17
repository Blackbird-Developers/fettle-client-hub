import { useMemo, useState } from "react";
import { AlertCircle, Eye, EyeOff, Loader2, RefreshCw, Star } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAdminTherapistReviews, useReviewClient, useUpdateReviewStatus } from "@/hooks/useAdminTherapistReviews";
import { useToast } from "@/hooks/use-toast";
import { isMissingFunctionError } from "@/lib/customerFollowups";
import { formatDateTime } from "@/lib/customerInsights";
import { FEEDBACK_STATUSES, type FeedbackStatus } from "@/lib/hubFeedback";
import {
  type AdminTherapistReview,
  DEFAULT_REVIEW_FILTERS,
  LOW_RATING_MAX,
  type ReviewFilters,
  filterReviews,
  reviewedTherapists,
  summariseReviews,
} from "@/lib/therapistReviews";
import { StatTile } from "./CustomerInsightsShared";

const STATUS_STYLES: Record<string, string> = {
  new: "bg-blue-50 text-blue-700 border-blue-200",
  read: "bg-muted text-muted-foreground border-border",
  actioned: "bg-green-50 text-green-700 border-green-200",
};

/**
 * Reviews page: clients' reviews of their therapists, newest first. Names are
 * hidden; showing one is a separate request that the activity log records.
 */
export function TherapistReviews() {
  const { data, error, isLoading, isFetching, refetch } = useAdminTherapistReviews();
  const [filters, setFilters] = useState<ReviewFilters>(DEFAULT_REVIEW_FILTERS);
  const setFilter = <K extends keyof ReviewFilters>(key: K, value: ReviewFilters[K]) =>
    setFilters((current) => ({ ...current, [key]: value }));

  const all = useMemo(() => data ?? [], [data]);
  const rows = useMemo(() => filterReviews(all, filters), [all, filters]);
  const summary = useMemo(() => summariseReviews(all), [all]);
  const therapists = useMemo(() => reviewedTherapists(all), [all]);

  if (isLoading) return <ReviewsLoading />;
  if (error) {
    return isMissingFunctionError(error) ? (
      <Alert>
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>Not set up yet</AlertTitle>
        <AlertDescription>Reviews show here once the reviews database update is applied.</AlertDescription>
      </Alert>
    ) : (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>Couldn't load reviews</AlertTitle>
        <AlertDescription className="mt-2">
          <p>{error.message}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => refetch()}>
            <RefreshCw className="h-3 w-3 mr-2" />
            Try Again
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  const filtered = filters.therapist !== "all" || filters.rating !== "all";

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`h-3 w-3 mr-2 ${isFetching ? "animate-spin" : ""}`} />
          {isFetching ? "Refreshing…" : "Refresh"}
        </Button>
      </div>

      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        <StatTile label="Unread" value={String(summary.new)} hint="Status still New" />
        <StatTile label="All reviews" value={String(summary.total)} />
        <StatTile
          label="Average rating"
          value={summary.averageRating === null ? "–" : `${summary.averageRating} / 5`}
        />
        <StatTile label="Can be shared" value={String(summary.shareable)} hint="Client ticked the public box" />
      </div>

      <Card className="border-border/50">
        <CardHeader className="space-y-3">
          <div>
            <CardTitle className="text-lg font-heading">Therapist reviews</CardTitle>
            <CardDescription>
              Clients are told their therapist won't see their review, so don't pass one on in a way that could identify
              them. Names are hidden, and the activity log records each time someone shows one.
            </CardDescription>
          </div>
          <ToggleGroup
            type="single"
            value={filters.status}
            onValueChange={(value) => value && setFilter("status", value as ReviewFilters["status"])}
            className="flex-wrap justify-start"
            aria-label="Review status"
          >
            <ToggleGroupItem value="all" variant="outline" size="sm">
              All ({summary.total})
            </ToggleGroupItem>
            {FEEDBACK_STATUSES.map((status) => (
              <ToggleGroupItem key={status.id} value={status.id} variant="outline" size="sm">
                {status.label} ({all.filter((row) => row.status === status.id).length})
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="review-therapist" className="text-xs text-muted-foreground">
                Therapist
              </Label>
              <Select value={filters.therapist} onValueChange={(value) => setFilter("therapist", value)}>
                <SelectTrigger id="review-therapist" className="w-[220px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All therapists</SelectItem>
                  {therapists.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="review-rating" className="text-xs text-muted-foreground">
                Rating
              </Label>
              <Select
                value={filters.rating}
                onValueChange={(value) => setFilter("rating", value as ReviewFilters["rating"])}
              >
                <SelectTrigger id="review-rating" className="w-[170px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All ratings</SelectItem>
                  <SelectItem value="low">{LOW_RATING_MAX} stars or fewer</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {filtered && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setFilters((current) => ({ ...DEFAULT_REVIEW_FILTERS, status: current.status }))}
              >
                Clear filters
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
              <Star className="h-8 w-8" />
              <p className="text-sm">{summary.total === 0 ? "No reviews yet." : "No reviews match these filters."}</p>
            </div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Therapist</TableHead>
                    <TableHead>Rating</TableHead>
                    <TableHead>Comment</TableHead>
                    <TableHead>Sharing</TableHead>
                    <TableHead>Written</TableHead>
                    <TableHead>Client</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.id} className={row.status === "new" ? "bg-blue-50/30" : undefined}>
                      <TableCell className="min-w-[130px] font-medium">{row.therapist_name}</TableCell>
                      <TableCell>
                        <Stars rating={row.rating} />
                      </TableCell>
                      <TableCell className="min-w-[240px] max-w-[480px]">
                        {row.comment ? (
                          <p className="whitespace-pre-wrap break-words text-sm">{row.comment}</p>
                        ) : (
                          <span className="text-xs text-muted-foreground">No comment</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {row.public_consent ? (
                          <Badge variant="outline" className="whitespace-nowrap bg-green-50 text-green-700 border-green-200">
                            Can be shared
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="whitespace-nowrap text-muted-foreground">
                            Private
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <p>{formatDateTime(row.created_at)}</p>
                        {row.updated_at && (
                          <p className="text-xs text-muted-foreground">Edited {formatDateTime(row.updated_at)}</p>
                        )}
                      </TableCell>
                      <TableCell>
                        <ClientCell row={row} />
                      </TableCell>
                      <TableCell>
                        <StatusCell row={row} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <p className="mt-3 text-xs text-muted-foreground">
                Showing {rows.length} of {summary.total}
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Stars({ rating }: { rating: number }) {
  return (
    <div className="flex items-center gap-0.5" role="img" aria-label={`${rating} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={`h-3.5 w-3.5 ${n <= rating ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30"}`}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

/** Hidden until "Show client" is pressed, and again after "Hide" or leaving the page. */
function ClientCell({ row }: { row: AdminTherapistReview }) {
  const { toast } = useToast();
  const { data: client, isSuccess, isPending, mutate, reset } = useReviewClient();

  if (!isSuccess) {
    return (
      <Button
        variant="outline"
        size="sm"
        className="h-8 whitespace-nowrap text-xs"
        disabled={isPending}
        onClick={() =>
          mutate(row.id, {
            onError: () =>
              toast({ title: "Couldn't show the client", description: "Please try again.", variant: "destructive" }),
          })
        }
      >
        {isPending ? <Loader2 className="h-3 w-3 mr-1.5 animate-spin" /> : <Eye className="h-3 w-3 mr-1.5" />}
        Show client
      </Button>
    );
  }

  return (
    <div className="min-w-[170px] space-y-0.5">
      <p className="font-medium">{client?.client_name ?? "No name"}</p>
      <p className="text-xs text-muted-foreground break-all">{client?.client_email ?? "No email"}</p>
      {client?.session_at && (
        <p className="text-xs text-muted-foreground">Session {formatDateTime(client.session_at)}</p>
      )}
      <Button variant="ghost" size="sm" className="h-7 px-2 -ml-2 text-xs text-muted-foreground" onClick={reset}>
        <EyeOff className="h-3 w-3 mr-1.5" />
        Hide
      </Button>
    </div>
  );
}

function StatusCell({ row }: { row: AdminTherapistReview }) {
  const { toast } = useToast();
  const updateStatus = useUpdateReviewStatus();

  return (
    <div className="min-w-[140px] space-y-1">
      <Select
        value={row.status}
        onValueChange={(next) =>
          updateStatus.mutate(
            { id: row.id, status: next as FeedbackStatus },
            {
              onError: () =>
                toast({ title: "Couldn't update the status", description: "Please try again.", variant: "destructive" }),
            }
          )
        }
        disabled={updateStatus.isPending}
      >
        <SelectTrigger
          className={`h-8 w-[130px] text-xs ${STATUS_STYLES[row.status] ?? ""}`}
          aria-label={`Status for the review of ${row.therapist_name}`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {FEEDBACK_STATUSES.map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {row.status_updated_by_email && row.status_updated_at && (
        <div className="text-[11px] text-muted-foreground">
          <p className="break-all">{row.status_updated_by_email}</p>
          <p>{formatDateTime(row.status_updated_at)}</p>
        </div>
      )}
    </div>
  );
}

function ReviewsLoading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading reviews">
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-20 w-full" />
        ))}
      </div>
      {[1, 2, 3, 4, 5].map((i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}
