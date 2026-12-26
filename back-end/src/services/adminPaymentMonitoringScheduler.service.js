import { scanStalePayments } from "./adminPaymentMonitoring.service.js";

const INTERVAL_MS = 5 * 60 * 1000;
const INITIAL_DELAY_MS = 60 * 1000;
let started = false;
let timer = null;

const scheduleNextRun = (delay) => {
  timer = setTimeout(async () => {
    try {
      const result = await scanStalePayments({ scheduled: true });
      if (result.skipped) {
        console.info("ADMIN_PAYMENT_MONITOR_SKIPPED", { reason: result.reason });
      } else {
        console.info("ADMIN_PAYMENT_MONITOR_COMPLETED", {
          scannedCount: result.scannedCount,
          staleCount: result.staleCount,
          newlyNotifiedCount: result.newlyNotifiedCount,
          itemsTruncated: result.itemsTruncated,
          checkedAt: result.checkedAt,
        });
      }
    } catch (error) {
      console.error("ADMIN_PAYMENT_MONITOR_FAILED", {
        errorType: error?.name || "Error",
      });
    } finally {
      scheduleNextRun(INTERVAL_MS);
    }
  }, delay);

  timer.unref?.();
};

export const startAdminPaymentMonitoringScheduler = () => {
  if (started) return false;
  started = true;
  scheduleNextRun(INITIAL_DELAY_MS);
  console.info("ADMIN_PAYMENT_MONITOR_SCHEDULER_STARTED", {
    intervalMinutes: INTERVAL_MS / 60000,
    initialDelaySeconds: INITIAL_DELAY_MS / 1000,
  });
  return true;
};
