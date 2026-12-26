import { config } from "./src/config/env.js";
import app from "./src/app.js";
import { expireUnsubmittedBankTransfers, purgeExpiredSoftDeletedOrders } from "./src/services/bankTransfer.service.js";
import { startAdminNotificationOutboxWorker } from "./src/services/adminNotificationOutbox.service.js";

const PORT = config.PORT;

app.listen(PORT, "127.0.0.1", () => {
  console.log(`Backend server is listening on port ${PORT} (${config.NODE_ENV}).`);
  startAdminNotificationOutboxWorker();

  const purgeExpiredOrders = () => {
    purgeExpiredSoftDeletedOrders().catch((error) => {
      console.error("ORDER TRASH PURGE JOB ERROR:", { errorType: error?.name || "Error" });
    });
  };

  const expirePendingTransfers = () => {
    expireUnsubmittedBankTransfers().catch((error) => {
      console.error("BANK TRANSFER EXPIRATION JOB ERROR:", {
        errorType: error?.name || "Error",
      });
    });
  };

  expirePendingTransfers();
  purgeExpiredOrders();
  const trashPurgeInterval = setInterval(purgeExpiredOrders, 60 * 60 * 1000);
  trashPurgeInterval.unref?.();
  const expirationInterval = setInterval(expirePendingTransfers, 30 * 1000);
  expirationInterval.unref?.();
});
