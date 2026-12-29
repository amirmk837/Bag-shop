// Keep user-provided wildcard characters literal in customer search.
export const buildUserSearchPattern = (value) => {
  const normalized = String(value ?? "").trim().slice(0, 100);
  const escaped = normalized.replace(/[\\%_]/g, (character) => `\\${character}`);
  return `%${escaped}%`;
};

// Customer-management endpoints must never grant administrative roles or permissions.
export const assertCustomerAccountMutation = ({ role, permissions }) => {
  if (role !== undefined && role !== "USER") {
    throw new Error("تغییر نقش مدیران فقط از بخش مدیریت مدیران مجاز است.");
  }

  if (permissions !== undefined && (!Array.isArray(permissions) || permissions.length > 0)) {
    throw new Error("تغییر مجوزهای مدیریتی از بخش مشتریان مجاز نیست.");
  }
};
