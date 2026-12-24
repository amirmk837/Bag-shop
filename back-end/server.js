import { config } from "./src/config/env.js";
import app from "./src/app.js";

const PORT = config.PORT;

app.listen(PORT, "127.0.0.1", () => {
  console.log(`Backend server is listening on port ${PORT} (${config.NODE_ENV}).`);
});
