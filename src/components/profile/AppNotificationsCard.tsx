import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import {
  NOTIFICATION_PREFERENCE_COPY,
  NOTIFICATION_PREFERENCE_KEYS,
  type AppNotificationSettings,
  type NotificationPreferenceKey,
  fetchAppNotificationSettings,
  readNotificationPreferences,
  saveNotificationPreferences,
  withNotificationPreference,
} from "@/lib/notificationPreferences";

// Push notification settings for the MyFettle app. Shown only to clients who
// have the app on a phone: for everyone else there is nothing to switch.
export function AppNotificationsCard() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const userId = user?.id;
  const queryKey = ["app-notification-settings", userId];

  const { data } = useQuery({
    queryKey,
    enabled: !!userId,
    staleTime: 60_000,
    queryFn: () => fetchAppNotificationSettings(userId as string),
  });

  const save = useMutation({
    mutationFn: ({ next }: { next: Record<string, unknown>; previous: AppNotificationSettings }) =>
      saveNotificationPreferences(userId as string, next),
    onError: (_error, { previous }) => {
      queryClient.setQueryData(queryKey, previous);
      toast({
        title: "Couldn't save that setting",
        description: "Please try again.",
        variant: "destructive",
      });
    },
  });

  if (!userId || !data?.hasApp) return null;

  const handleChange = (key: NotificationPreferenceKey, on: boolean) => {
    const next = withNotificationPreference(data.raw, key, on);
    queryClient.setQueryData<AppNotificationSettings>(queryKey, {
      ...data,
      raw: next,
      preferences: readNotificationPreferences(next),
    });
    save.mutate({ next, previous: data });
  };

  return (
    <Card className="border-border/50 animate-fade-in" style={{ animationDelay: "0.15s" }}>
      <CardHeader>
        <CardTitle className="font-heading flex items-center gap-2">
          <Bell className="h-5 w-5 text-primary" />
          App notifications
        </CardTitle>
        <CardDescription className="text-xs">
          What the MyFettle app on your phone tells you about. Emails aren't affected.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {NOTIFICATION_PREFERENCE_KEYS.map((key, index) => {
          const copy = NOTIFICATION_PREFERENCE_COPY[key];
          const id = `app-notification-${key}`;
          return (
            <div key={key} className="space-y-4">
              {index > 0 && <Separator />}
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label htmlFor={id} className="text-sm font-medium cursor-pointer">
                    {copy.label}
                  </Label>
                  <p id={`${id}-description`} className="text-xs text-muted-foreground">
                    {copy.description}
                  </p>
                </div>
                <Switch
                  id={id}
                  aria-describedby={`${id}-description`}
                  checked={data.preferences[key]}
                  disabled={save.isPending}
                  onCheckedChange={(on) => handleChange(key, on)}
                />
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
