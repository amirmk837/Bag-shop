import bcrypt from "bcryptjs";
import prisma from "../config/prisma.js";
import { createRegistrationConflictError } from "../utils/registrationErrors.js";
import { createAuthToken, verifyToken } from "../utils/jwtTokens.js";
import { isValidPassword } from "../utils/passwordPolicy.js";

export { createAuthToken, verifyToken, isValidPassword };

const createInputValidationError = (message) => {
  const error = new Error(message);
  error.status = 400;
  return error;
};

// =========================================
// PHONE
// =========================================

export const normalizePhone = (value) => {
  if (typeof value !== "string") {
    return null;
  }

  let phone = value.trim();

  if (phone.startsWith("+98")) {
    phone = `0${phone.slice(3)}`;
  } else if (phone.startsWith("0098")) {
    phone = `0${phone.slice(4)}`;
  }

  if (!/^09\d{9}$/.test(phone)) {
    return null;
  }

  return phone;
};

// =========================================
// PASSWORD
// =========================================

export const hashPassword = async (password) => {
  return bcrypt.hash(password, 12);
};

// =========================================
// LOGIN
// =========================================

export const loginUser = async (identifier, password) => {
  if (
    typeof identifier !== "string" ||
    typeof password !== "string" ||
    !identifier.trim() ||
    !password
  ) {
    const error = new Error("نام کاربری یا شماره موبایل و رمز عبور الزامی است.");
    error.status = 400;
    throw error;
  }

  const normalizedIdentifier = identifier.trim();
  const normalizedPhone = normalizePhone(normalizedIdentifier);

  const conditions = [
    {
      username: normalizedIdentifier,
    },
  ];

  if (normalizedPhone) {
    conditions.push({
      phone: normalizedPhone,
    });
  }

  const user = await prisma.user.findFirst({
    where: {
      OR: conditions,
    },
  });

  if (!user) {
    const error = new Error("اطلاعات ورود نادرست است.");
    error.status = 401;
    throw error;
  }

  if (!user.isActive || user.deletedAt) {
    const error = new Error("اطلاعات ورود نادرست است.");
    error.status = 401;
    throw error;
  }

  const passwordMatches = await bcrypt.compare(password, user.passwordHash);

  if (!passwordMatches) {
    const error = new Error("اطلاعات ورود نادرست است.");
    error.status = 401;
    throw error;
  }

  return prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });
};

// =========================================
// REGISTER
// =========================================

export const registerUser = async (username, phone, password) => {
  if (typeof username !== "string") {
    throw createInputValidationError("نام کاربری نامعتبر است.");
  }

  const normalizedUsername = username.trim();

  if (normalizedUsername.length < 3 || normalizedUsername.length > 30) {
    throw createInputValidationError("نام کاربری باید بین ۳ تا ۳۰ کاراکتر باشد.");
  }

  const normalizedPhone = normalizePhone(phone);

  if (!normalizedPhone) {
    throw createInputValidationError("شماره موبایل نامعتبر است.");
  }

  if (!isValidPassword(password)) {
    throw createInputValidationError(
      "رمز عبور باید حداقل ۸ کاراکتر و فقط شامل حروف انگلیسی، اعداد و نمادها باشد.",
    );
  }

  // Check each unique field independently so both conflicts can be reported.
  const [usernameConflict, phoneConflict] = await Promise.all([
    prisma.user.findUnique({
      where: { username: normalizedUsername },
      select: { id: true },
    }),
    prisma.user.findUnique({
      where: { phone: normalizedPhone },
      select: { id: true },
    }),
  ]);

  const conflictingFields = [];
  if (usernameConflict) conflictingFields.push("username");
  if (phoneConflict) conflictingFields.push("phone");

  if (conflictingFields.length) {
    throw createRegistrationConflictError(conflictingFields);
  }

  const passwordHash = await hashPassword(password);

  const user = await prisma.user.create({
    data: {
      username: normalizedUsername,
      phone: normalizedPhone,
      passwordHash,
      role: "USER",
      permissions: [],
      isActive: true,
      deletedAt: null,
      lastLoginAt: new Date(),
    },
  });

  return user;
};

// =========================================
// CURRENT USER
// =========================================

export const invalidateUserTokens = async (userId) => {
  return prisma.user.update({
    where: { id: Number(userId) },
    data: { tokenVersion: { increment: 1 } },
    select: { id: true },
  });
};

export const getAuthUserById = async (userId) => {
  return prisma.user.findUnique({
    where: { id: Number(userId) },
    select: { id: true, tokenVersion: true, isActive: true, deletedAt: true },
  });
};

export const getUserById = async (userId) => {
  return prisma.user.findUnique({
    where: {
      id: Number(userId),
    },
    select: {
      id: true,
      username: true,
      phone: true,
      role: true,
      permissions: true,
      isActive: true,
      deletedAt: true,
      createdAt: true,
      updatedAt: true,
    },
  });
};


// ثبت تلاش ناموفق فقط وقتی شناسه واردشده متعلق به حساب مدیر موجود باشد.
export const auditFailedAdminLogin = async (identifier) => {
  if (typeof identifier !== "string" || !identifier.trim()) return;

  const normalizedIdentifier = identifier.trim();
  const normalizedPhone = normalizePhone(normalizedIdentifier);
  const conditions = [{ username: normalizedIdentifier }];
  if (normalizedPhone) conditions.push({ phone: normalizedPhone });

  const admin = await prisma.user.findFirst({
    where: { OR: conditions, role: { in: ["ADMIN", "ADMIN_STAFF"] } },
    select: { id: true },
  });

  if (!admin) return;

  await prisma.adminAuditLog.create({
    data: {
      adminId: admin.id,
      action: "ADMIN_LOGIN_FAILED",
      targetType: "ADMIN",
      targetId: admin.id,
      details: { reason: "INVALID_CREDENTIALS" },
    },
  });
};
