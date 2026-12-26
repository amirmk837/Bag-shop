import { config } from "./src/config/env.js";
import app from "./src/app.js";
import prisma from "./src/config/prisma.js";
import { expireUnsubmittedBankTransfers, purgeExpiredSoftDeletedOrders } from "./src/services/bankTransfer.service.js";
import { startAdminNotificationOutboxWorker } from "./src/services/adminNotificationOutbox.service.js";

const PORT = config.PORT;
const server = app.listen(PORT, "127.0.0.1", () => {
  console.log(`Backend server is listening on port ${PORT} (${config.NODE_ENV}).`);

  const stopOutboxWorker = startAdminNotificationOutboxWorker();
  const activeBackgroundJobs = new Set();
  const runBackgroundJob = (job) => {
    const task = Promise.resolve().then(job);
    activeBackgroundJobs.add(task);
    task.finally(() => activeBackgroundJobs.delete(task));
    return task;
  };
  const purgeExpiredOrders = () => runBackgroundJob(() =>
    purgeExpiredSoftDeletedOrders().catch((error) => {
      console.error("ORDER TRASH PURGE JOB ERROR:", { errorType: error?.name || "Error" });
    }),
  );
  const expirePendingTransfers = () => runBackgroundJob(() =>
    expireUnsubmittedBankTransfers().catch((error) => {
      console.error("BANK TRANSFER EXPIRATION JOB ERROR:", {
        errorType: error?.name || "Error",
      });
    }),
  );

  expirePendingTransfers();
  purgeExpiredOrders();
  const trashPurgeInterval = setInterval(purgeExpiredOrders, 60 * 60 * 1000);
  trashPurgeInterval.unref?.();
  const expirationInterval = setInterval(expirePendingTransfers, 30 * 1000);
  expirationInterval.unref?.();

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.info("SERVER_SHUTDOWN_STARTED", { signal });

    clearInterval(trashPurgeInterval);
    clearInterval(expirationInterval);

    const closeHttpServer = new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeIdleConnections?.();
    });

    try {
      await Promise.all([closeHttpServer, stopOutboxWorker(), ...activeBackgroundJobs]);
      await prisma.$disconnect();
      console.info("SERVER_SHUTDOWN_COMPLETED", { signal });
      process.exitCode = 0;
    } catch (error) {
      console.error("SERVER_SHUTDOWN_FAILED", { signal, errorType: error?.name || "Error" });
      await prisma.$disconnect().catch(() => {});
      process.exitCode = 1;
    }
  };

  process.once("SIGTERM", () => { void shutdown("SIGTERM"); });
  process.once("SIGINT", () => { void shutdown("SIGINT"); });
});
