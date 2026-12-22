// Keep user-provided wildcard characters literal in customer search.
export const buildUserSearchPattern = (value) => {
  const normalized = String(value ?? "").trim().slice(0, 100);
  const escaped = normalized.replace(/[\\%_]/g, (character) => `\\${character}`);
  return `%${escaped}%`;
};
