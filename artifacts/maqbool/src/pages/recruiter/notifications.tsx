import { useLocation } from "wouter";
import { Button } from "@workspace/design-system/button";
import { NotificationFeed, type FeedNotification } from "@/components/shared/notification-feed";
import { useAuth } from "@/lib/auth";
import {
  notificationHref,
  useNotificationMutations,
  useNotifications,
} from "@/lib/workflow-api";

export default function RecruiterNotifications() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const notificationsQuery = useNotifications(user?.id);
  const mutations = useNotificationMutations(user?.id);

  if (notificationsQuery.isPending) {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading notifications…</p>;
  }
  if (notificationsQuery.isError) {
    return (
      <div className="py-12 text-center space-y-3">
        <p role="alert" className="text-sm text-destructive">
          We couldn’t load notifications. {notificationsQuery.error instanceof Error ? notificationsQuery.error.message : "Please try again."}
        </p>
        <Button variant="outline" onClick={() => void notificationsQuery.refetch()}>Retry</Button>
      </div>
    );
  }

  async function openNotification(item: FeedNotification) {
    if (!item.read) await mutations.markRead.mutateAsync(item.id);
    if (item.actionUrl) setLocation(notificationHref(item.actionUrl, "recruiter"));
  }

  return (
    <NotificationFeed
      items={notificationsQuery.data ?? []}
      description="Applications, interviews, offers and messages across your jobs."
      onRead={(id) => {
        if (!mutations.markRead.isPending) mutations.markRead.mutate(id);
      }}
      onReadAll={() => {
        if (!mutations.markAllRead.isPending) mutations.markAllRead.mutate();
      }}
      onOpen={(item) => { void openNotification(item).catch(() => undefined); }}
      isReadAllPending={mutations.markAllRead.isPending}
      errorMessage={
        mutations.markRead.isError || mutations.markAllRead.isError
          ? "We couldn’t update the notification. Please try again."
          : undefined
      }
    />
  );
}
