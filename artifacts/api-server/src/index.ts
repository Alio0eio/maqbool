import app from "./app";
import { config } from "./config";
import { logger } from "./lib/logger";
import { db } from "@workspace/db";
import { dispatchNotificationOutbox } from "./services/notification-workflow";

app.listen(config.port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port: config.port }, "Server listening");
});

const notificationDeliveryInterval = setInterval(() => {
  void dispatchNotificationOutbox(db).catch((err: unknown) => {
    logger.error({ err }, "Notification outbox dispatch failed");
  });
}, 5000);
notificationDeliveryInterval.unref();
void dispatchNotificationOutbox(db).catch((err: unknown) => {
  logger.error({ err }, "Initial notification outbox dispatch failed");
});
