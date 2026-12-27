import {
  createAuthToken,
  getUserById,
  loginUser,
  registerUser,
  auditFailedAdminLogin,
  invalidateUserTokens,
} from "../services/auth.service.js";
import { getRegistrationConflictMessage } from "../utils/registrationErrors.js";
import { recordAdminAudit } from "../services/adminAudit.service.js";
import { AUTH_COOKIE_NAME } from "../utils/authCookie.js";

const auditAdminAuthEvent = async (user, action) => {
  if (!user || !["ADMIN", "ADMIN_STAFF"].includes(user.role)) return;

  try {
    await recordAdminAudit({
      adminId: user.id,
      action,
      targetType: "ADMIN",
      targetId: user.id,
      details: { method: "PASSWORD" },
    });
  } catch (error) {
    // Audit failures must not prevent a valid login or secure logout.
    console.error("ADMIN AUTH AUDIT ERROR:", {
      action,
      errorType: error?.name || "Error",
    });
  }
};

const COOKIE_NAME = AUTH_COOKIE_NAME;

const hasObjectBody = (body) =>
  body !== null && typeof body === "object" && !Array.isArray(body);

const getCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  path: "/",
});

const COOKIE_MAX_AGE = 24 * 60 * 60 * 1000;

const toPublicUser = (user) => ({
  id: user.id,
  username: user.username,
  phone: user.phone,
  role: user.role,
  permissions: user.permissions,
  isActive: user.isActive,
  deletedAt: user.deletedAt,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

// =========================================
// LOGIN
// =========================================

export const loginController = async (req, res) => {
  try {
    if (!hasObjectBody(req.body)) {
      return res.status(400).json({
        message: "نام کاربری یا شماره تماس و رمز عبور الزامی است.",
      });
    }

    const { identifier, password } = req.body;
    if (
      typeof identifier !== "string" ||
      !identifier.trim() ||
      typeof password !== "string" ||
      !password
    ) {
      return res.status(400).json({
        message: "نام کاربری یا شماره تماس و رمز عبور الزامی است.",
      });
    }

    const user = await loginUser(identifier, password);

    if (!user) {
      return res.status(401).json({
        message: "اطلاعات ورود صحیح نیست.",
      });
    }

    await auditAdminAuthEvent(user, "ADMIN_LOGIN_SUCCESS");

    const token = createAuthToken(user);

    res.cookie(COOKIE_NAME, token, {
      ...getCookieOptions(),
      maxAge: COOKIE_MAX_AGE,
    });

    return res.status(200).json({
      message: "ورود با موفقیت انجام شد.",
      user: toPublicUser(user),
    });
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;

    if (status === 401) {
      try {
        await auditFailedAdminLogin(req.body?.identifier);
      } catch (auditError) {
        console.error("ADMIN LOGIN AUDIT ERROR:", {
          errorType: auditError?.name || "Error",
        });
      }
    }

    if (status >= 500) {
      console.error("LOGIN CONTROLLER ERROR:", {
        errorType: error?.name || "Error",
      });
    }

    return res.status(status).json({
      message: status >= 500
        ? "ورود در حال حاضر امکان‌پذیر نیست؛ دوباره تلاش کنید."
        : error.message,
    });
  }
};

// =========================================
// REGISTER
// =========================================

export const registerController = async (req, res) => {
  try {
    if (!hasObjectBody(req.body)) {
      return res.status(400).json({
        message: "نام کاربری، شماره تماس و رمز عبور الزامی است.",
      });
    }

    const { username, phone, password } = req.body;
    if (
      typeof username !== "string" ||
      !username.trim() ||
      typeof phone !== "string" ||
      !phone.trim() ||
      typeof password !== "string" ||
      !password
    ) {
      return res.status(400).json({
        message: "نام کاربری، شماره تماس و رمز عبور الزامی است.",
      });
    }

    const user = await registerUser(username, phone, password);

    if (!user) {
      return res.status(400).json({
        message: "اطلاعات ثبت‌نام صحیح نیست.",
      });
    }

    const token = createAuthToken(user);

    res.cookie(COOKIE_NAME, token, {
      ...getCookieOptions(),
      maxAge: COOKIE_MAX_AGE,
    });

    return res.status(201).json({
      message: "حساب کاربری با موفقیت ساخته شد.",
      user: toPublicUser(user),
    });
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;

    if (error?.code === "REGISTRATION_CONFLICT") {
      return res.status(409).json({
        message: error.message,
      });
    }

    // پوشش رقابت درخواست‌های هم‌زمان: در این حالت قید UNIQUE دیتابیس
    // ممکن است پیش از بررسی اولیه، خطای P2002 ایجاد کند.
    if (error?.code === "P2002") {
      return res.status(409).json({
        message: getRegistrationConflictMessage(error?.meta?.target),
      });
    }

    if (status >= 500) {
      console.error("REGISTER CONTROLLER ERROR:", {
        errorType: error?.name || "Error",
        code: error?.code,
      });
    }

    return res.status(status).json({
      message: status >= 400 && status < 500
        ? error.message
        : "ثبت‌نام در حال حاضر امکان‌پذیر نیست؛ دوباره تلاش کنید.",
    });
  }
};

// =========================================
// ME
// =========================================

export const meController = async (req, res) => {
  try {
    const user = await getUserById(req.user.id);

    if (!user) {
      return res.status(401).json({
        message: "کاربر پیدا نشد.",
      });
    }

    return res.status(200).json({
      user: toPublicUser(user),
    });
  } catch (error) {
    console.error("Me controller error:", {
      errorType: error?.name || "Error",
    });

    return res.status(500).json({
      message: "خطا در دریافت اطلاعات کاربر.",
    });
  }
};

// =========================================
// LOGOUT
// =========================================

export const logoutController = async (req, res) => {
  try {
    await invalidateUserTokens(req.user.id);
  } catch (error) {
    console.error("LOGOUT CONTROLLER ERROR:", {
      errorType: error?.name || "Error",
    });
    return res.status(500).json({
      message: "خروج امن انجام نشد؛ دوباره تلاش کنید.",
    });
  }

  await auditAdminAuthEvent(req.user, "ADMIN_LOGOUT");

  res.clearCookie(COOKIE_NAME, getCookieOptions());

  return res.status(200).json({
    message: "با موفقیت خارج شدید.",
  });
};
