import { config } from "./src/config/env.js";
import app from "./src/app.js";
import { expireUnsubmittedBankTransfers } from "./src/services/bankTransfer.service.js";

const PORT = config.PORT;

app.listen(PORT, "127.0.0.1", () => {
  console.log(`Backend server is listening on port ${PORT} (${config.NODE_ENV}).`);

  const expirePendingTransfers = () => {
    expireUnsubmittedBankTransfers().catch((error) => {
      console.error("BANK TRANSFER EXPIRATION JOB ERROR:", {
        errorType: error?.name || "Error",
      });
    });
  };

  expirePendingTransfers();
  const expirationInterval = setInterval(expirePendingTransfers, 30 * 1000);
  expirationInterval.unref?.();
});
