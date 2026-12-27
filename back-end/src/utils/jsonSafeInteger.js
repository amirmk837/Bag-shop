const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);

export const toJsonSafeInteger = (value) => {
  if (value == null) return null;

  let integer;
  if (typeof value === "bigint") {
    integer = value;
  } else if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new RangeError("Value must be a safe integer before JSON serialization.");
    }
    return value;
  } else if (typeof value === "string" && /^-?\\d+$/.test(value)) {
    integer = BigInt(value);
  } else {
    throw new TypeError("Value must be an integer, bigint, or null.");
  }

  return integer >= MIN_SAFE_BIGINT && integer <= MAX_SAFE_BIGINT
    ? Number(integer)
    : integer.toString();
};
