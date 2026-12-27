import { test, expect } from "@playwright/test";
import { Buffer } from "node:buffer";

test("storefront entry point renders without a client-side crash", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/");
  await expect(page.locator("body")).toBeVisible();
  await expect(page.locator("main")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("صفحه پیدا نشد");

  expect(pageErrors).toEqual([]);
});

test("privacy page exposes analytics controls and prevents visits after opt-out", async ({ page }) => {
  const pageErrors = [];
  let analyticsVisitRequests = 0;
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.route("**/api/auth/me", async (route) => {
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ message: "Unauthorized" }),
    });
  });
  await page.route("**/api/site-settings", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: { storeName: "Persoona", phone: "09120000000" } }),
    });
  });
  await page.route("**/api/analytics/visit", async (route) => {
    analyticsVisitRequests += 1;
    await route.fulfill({ status: 204, body: "" });
  });

  await page.goto("/privacy");
  await expect(page.getByRole("heading", { name: "سیاست حریم خصوصی" })).toBeVisible();
  await expect(page.getByText(/شناسه تصادفی مستعار/)).toBeVisible();
  await expect.poll(() => analyticsVisitRequests).toBe(1);

  const optOutButton = page.getByRole("button", { name: "غیرفعال‌کردن آمار بازدید" });
  await expect(optOutButton).toHaveAttribute("aria-pressed", "false");
  await optOutButton.click();

  await expect(page.getByText("ثبت آمار بازدید در این مرورگر غیرفعال است.")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("bag-store-analytics-opt-out"))).toBe("true");
  expect(await page.evaluate(() => localStorage.getItem("bag-store-visitor"))).toBeNull();

  // A full reload must retain the choice and must not send another visit event.
  await page.reload();
  await expect(page.getByRole("heading", { name: "سیاست حریم خصوصی" })).toBeVisible();
  await expect(page.getByText("ثبت آمار بازدید در این مرورگر غیرفعال است.")).toBeVisible();
  await expect.poll(() => analyticsVisitRequests).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem("bag-store-analytics-opt-out"))).toBe("true");
  expect(await page.evaluate(() => localStorage.getItem("bag-store-visitor"))).toBeNull();
  expect(pageErrors).toEqual([]);
});

test("checkout redirects unauthenticated visitors to customer login", async ({ page }) => {
  await page.route("**/auth/me", async (route) => {
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ message: "Unauthorized" }),
    });
  });

  await page.goto("/checkout");
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
});

test("guest cart explains that sign-in is required and offers the login route", async ({ page }) => {
  await page.route("**/auth/me", async (route) => {
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ message: "Unauthorized" }),
    });
  });

  await page.goto("/cart");
  await expect(page.getByRole("heading", { name: "سبد خریدت منتظرته" })).toBeVisible();
  await expect(page.locator('a[href="/login"]').last()).toHaveAttribute("href", "/login");
});

test("customer can add a product, create a bank-transfer order, and submit a receipt", async ({ page }) => {
  const product = {
    productCode: "TEST-BAG-001",
    title: "کوله پشتی آزمایشی Persoona",
    brand: "Persoona",
    price: 125000,
    count: 8,
    color: ["مشکی"],
    images: [],
    description: "محصول آزمایشی برای بررسی مسیر خرید.",
  };
  const savedAddress = {
    recipientName: "مشتری آزمایشی",
    recipientPhone: "09123456789",
    province: "تهران",
    city: "تهران",
    addressLine: "خیابان آزمایشی، پلاک ۱",
    postalCode: "1234567890",
    plateNumber: "۱",
    unitNumber: "۲",
  };
  const cart = {
    id: 21,
    totalItems: 1,
    subtotal: 125000,
    items: [{
      id: 31,
      productCode: product.productCode,
      title: product.title,
      color: "مشکی",
      quantity: 1,
      maxQuantity: 8,
      price: 125000,
      subtotal: 125000,
      images: [],
    }],
  };
  let createdOrderPayload = null;
  let receiptWasSubmitted = false;

  await page.route("**/api/auth/me", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ user: { id: 9001, role: "USER", username: "browser-test" } }),
    });
  });
  await page.route("**/api/products/TEST-BAG-001", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: product }) });
  });
  await page.route("**/api/cart", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(cart) });
      return;
    }
    await route.continue();
  });
  await page.route("**/api/cart/items", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    const payload = route.request().postDataJSON();
    expect(payload).toEqual({ productCode: product.productCode, quantity: 1, color: "مشکی" });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(cart) });
  });
  await page.route("**/api/auth/address", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ address: savedAddress }) });
  });
  await page.route("**/api/shipping-methods/active", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [{ id: 3, name: "ارسال آزمایشی", description: "ویژه تست مرورگر", price: 25000, isActive: true }] }) });
  });
  await page.route("**/api/bank-transfers/accounts", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [{ id: 7, bankName: "بانک آزمایشی", accountHolder: "Persoona Test", cardNumber: "1111-2222-3333-4444" }] }) });
  });
  await page.route("**/api/bank-transfers/settings", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { reviewHoursText: "محیط آزمایشی؛ هیچ پرداخت واقعی انجام نمی‌شود." } }) });
  });
  await page.route("**/api/bank-transfers/start", async (route) => {
    createdOrderPayload = route.request().postDataJSON();
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ data: {
        paymentId: 456,
        orderId: 789,
        amountToman: 150000,
        bankName: "بانک آزمایشی",
        accountHolder: "Persoona Test",
        cardNumber: "1111-2222-3333-4444",
      } }),
    });
  });
  await page.route("**/api/bank-transfers/payments/456/receipt", async (route) => {
    receiptWasSubmitted = route.request().method() === "POST";
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { submitted: true } }) });
  });

  await page.goto("/product/TEST-BAG-001");
  await expect(page.getByRole("heading", { name: product.title })).toBeVisible();
  await page.getByRole("button", { name: "افزودن به سبد خرید" }).click();
  await expect(page.getByText("به سبد خرید اضافه شد")).toBeVisible();
  await page.locator('a[href="/cart"]').last().click();

  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByRole("heading", { name: "سبد خرید" })).toBeVisible();
  await expect(page.getByText(/۱۲۵٬۰۰۰ تومان/).first()).toBeVisible();
  await page.getByRole("link", { name: "ادامه فرایند خرید" }).click();

  await expect(page).toHaveURL(/\/checkout$/);
  await expect(page.getByRole("heading", { name: "تکمیل سفارش" })).toBeVisible();
  await expect(page.getByText("مشتری آزمایشی")).toBeVisible();
  await expect(page.getByText(/۱۵۰٬۰۰۰ تومان/).first()).toBeVisible();

  const submitOrder = page.getByRole("button", { name: "ادامه و پرداخت" });
  await expect(submitOrder).toBeEnabled();
  await submitOrder.click();

  await expect(page.getByRole("heading", { name: "اطلاعات واریز سفارش" })).toBeVisible();
  await expect(page.getByText(/۷۸۹/).first()).toBeVisible();
  await expect(page.getByText("بانک آزمایشی")).toBeVisible();
  await expect(page.getByText("Persoona Test")).toBeVisible();
  await expect(page.getByText("1111-2222-3333-4444")).toBeVisible();
  await expect(page.getByRole("button", { name: "کپی شماره کارت" })).toBeVisible();
  expect(createdOrderPayload).toEqual({ shippingMethodId: 3, accountId: 7 });

  await page.locator("#bank-transfer-receipt").setInputFiles({
    name: "receipt-test.png",
    mimeType: "image/png",
    buffer: Buffer.from("browser-test-receipt"),
  });
  await page.getByRole("button", { name: "ثبت رسید برای بررسی" }).click();

  await expect(page.getByText(/رسید ثبت شده و در انتظار بررسی مدیر است/)).toBeVisible();
  expect(receiptWasSubmitted).toBe(true);
});



test("admin analytics displays most viewed products from the selected report range", async ({ page }) => {
  const product = {
    productCode: "ANALYTICS-BAG-001",
    title: "کوله پشتی محبوب آزمایشی",
    viewCount: 2400,
    uniqueVisitors: 810,
  };

  await page.route("**/api/auth/me", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        user: {
          id: 9101,
          username: "analytics-browser-test",
          role: "ADMIN_STAFF",
          permissions: ["VIEW_ANALYTICS"],
        },
      }),
    });
  });

  await page.route("**/api/admin/analytics/report?*", async (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get("days")).toBe("30");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        rangeDays: 30,
        summary: {
          totalOrders: 3,
          paidOrders: 3,
          paidRevenue: 450000,
          averageOrderValue: 150000,
          newCustomers: 2,
          totalCustomers: 12,
        },
        siteVisits: {
          summary: { pageViews: 4200, uniqueVisitors: 1300 },
          daily: [],
        },
        mostViewedProducts: [product],
        orderStatuses: [{ status: "PAID", count: 3 }],
        bestSellingProducts: [],
      }),
    });
  });
  await page.route("**/api/admin/analytics/logged-in-users?*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } }),
    });
  });
  await page.route("**/api/admin/analytics/my-page-visits", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [] }) });
  });
  await page.route("**/api/admin/analytics/my-activity", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [] }) });
  });

  await page.goto("/admin/analytics");
  await expect(page.getByRole("heading", { name: "گزارش عملکرد فروشگاه" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "محبوب‌ترین محصولات" })).toBeVisible();
  await expect(page.getByText(product.title)).toBeVisible();
  await expect(page.getByText(/۲٬۴۰۰ بازدید/)).toBeVisible();
  await expect(page.getByText(/۸۱۰ بازدیدکننده یکتا/)).toBeVisible();
});
