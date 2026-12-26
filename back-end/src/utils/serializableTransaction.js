const RETRYABLE_CODES = new Set(["P2034", "40001", "40P01"]);
const RETRYABLE_MESSAGES = [
  /transactionwriteconflict/i,
  /could not serialize access/i,
  /serialization failure/i,
  /deadlock detected/i,
];

export const isRetryableTransactionConflict = (error) => {
  const pending = [error];
  const visited = new Set();

  while (pending.length) {
    const current = pending.pop();
    if (!current || (typeof current !== "object" && typeof current !== "function") || visited.has(current)) {
      continue;
    }
    visited.add(current);

    if (RETRYABLE_CODES.has(String(current.code || "").toUpperCase())) return true;

    const message = [
      current.message,
      current.name,
      current.cause?.message,
      current.originalError?.message,
    ].filter(Boolean).join(" ");
    if (RETRYABLE_MESSAGES.some((pattern) => pattern.test(message))) return true;

    if (current.cause) pending.push(current.cause);
    if (current.originalError) pending.push(current.originalError);
    if (current.meta?.cause) pending.push(current.meta.cause);
  }

  return false;
};

export const runSerializableTransaction = async (
  prisma,
  operation,
  { maxAttempts = 5, baseDelayMs = 25, onRetry } = {},
) => {
  if (!prisma || typeof prisma.$transaction !== "function") {
    throw new TypeError("A Prisma client is required for serializable transactions.");
  }
  if (typeof operation !== "function") {
    throw new TypeError("A transaction callback is required.");
  }
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) {
    throw new RangeError("maxAttempts must be an integer between 1 and 10.");
  }
  if (!Number.isFinite(baseDelayMs) || baseDelayMs < 0 || baseDelayMs > 1000) {
    throw new RangeError("baseDelayMs must be between 0 and 1000 milliseconds.");
  }
  if (onRetry !== undefined && typeof onRetry !== "function") {
    throw new TypeError("onRetry must be a function when provided.");
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await prisma.$transaction(operation, { isolationLevel: "Serializable" });
    } catch (error) {
      if (!isRetryableTransactionConflict(error) || attempt === maxAttempts) {
        throw error;
      }
      const delayMs = Math.min(baseDelayMs * attempt + Math.floor(Math.random() * Math.max(1, baseDelayMs)), 1000);
      if (onRetry) {
        try {
          onRetry({ attempt, nextAttempt: attempt + 1, maxAttempts, delayMs, error });
        } catch {
          // Diagnostic hooks must never change transaction correctness.
        }
      }
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  throw new Error("Serializable transaction retry limit exceeded.");
};
