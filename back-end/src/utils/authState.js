const permissionSet = (permissions) =>
  Array.isArray(permissions) ? [...new Set(permissions)].sort() : [];

export const arePermissionsEqual = (left, right) => {
  const leftSet = permissionSet(left);
  const rightSet = permissionSet(right);
  return leftSet.length === rightSet.length &&
    leftSet.every((permission, index) => permission === rightSet[index]);
};

export const hasAuthStateChanged = (before, after) =>
  before.role !== after.role ||
  before.isActive !== after.isActive ||
  !arePermissionsEqual(before.permissions, after.permissions);
