const serializeBigIntValue = (value) => {
  if (typeof value === "bigint") {
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : value.toString();
  }

  if (Array.isArray(value)) {
    return value.map(serializeBigIntValue);
  }

  if (value && typeof value === "object") {
    if (value instanceof Date || Buffer.isBuffer(value)) return value;

    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        serializeBigIntValue(item),
      ]),
    );
  }

  return value;
};

export const bigintJson = (_req, res, next) => {
  const originalJson = res.json;

  res.json = function jsonWithBigInt(body) {
    return originalJson.call(this, serializeBigIntValue(body));
  };

  next();
};

export { serializeBigIntValue };
