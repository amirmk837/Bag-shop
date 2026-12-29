export const isValidPassword = (password) => {
  if (typeof password !== "string") return false;
  const byteLength = Buffer.byteLength(password, "utf8");
  if (password.length < 8 || byteLength > 72) return false;
  return /^[\x21-\x7E]+$/.test(password);
};
