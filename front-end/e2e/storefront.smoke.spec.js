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

test("customer can start bank-transfer checkout and submit a receipt without creating an order", async ({ page }) => {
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
  let checkoutPayload = null;
  let receiptWasSubmitted = false;
  let orderCreatedBeforeApproval = false;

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
  await page.route("**/api/payments/availability", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, data: { zarinpalAvailable: false, environment: null } }),
    });
  });
  await page.route("**/api/bank-transfers/accounts", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [{ id: 7, bankName: "بانک آزمایشی", accountHolder: "Persoona Test", cardNumber: "1111-2222-3333-4444" }] }) });
  });
  await page.route("**/api/bank-transfers/settings", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { reviewHoursText: "محیط آزمایشی؛ هیچ پرداخت واقعی انجام نمی‌شود." } }) });
  });
  await page.route("**/api/bank-transfers/start", async (route) => {
    checkoutPayload = route.request().postDataJSON();
    orderCreatedBeforeApproval = false;
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ data: {
        checkoutAttemptId: 321,
        orderId: null,
        status: "CREATED",
        amountRial: 1500000,
        amountToman: 150000,
        accountId: 7,
        bankName: "بانک آزمایشی",
        accountHolder: "Persoona Test",
        cardNumber: "1111-2222-3333-4444",
        receiptDeadlineAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      } }),
    });
  });
  await page.route("**/api/bank-transfers/checkouts/321/status", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: {
        checkoutAttemptId: 321,
        paymentStatus: receiptWasSubmitted ? "REQUESTED" : "CREATED",
        orderId: null,
        orderStatus: null,
        totalAmount: 150000,
        amountRial: 1500000,
        amountToman: 150000,
        bankName: "بانک آزمایشی",
        accountHolder: "Persoona Test",
        cardNumber: "1111-2222-3333-4444",
        receiptStatus: receiptWasSubmitted ? "PENDING" : null,
        rejectionReason: null,
        receiptDeadlineAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        requiresManualReview: false,
      } }),
    });
  });
  await page.route("**/api/bank-transfers/checkouts/321/receipt", async (route) => {
    receiptWasSubmitted = route.request().method() === "POST";
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ data: { id: 654, checkoutAttemptId: 321, status: "PENDING" } }),
    });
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

  await expect(page).toHaveURL("http://127.0.0.1:4173/payment/bank-transfer?checkoutId=321");
  await expect(page.getByRole("heading", { name: "پرداخت کارت‌به‌کارت" })).toBeVisible();
  await expect(page.getByText("بانک آزمایشی")).toBeVisible();
  await expect(page.getByText("Persoona Test")).toBeVisible();
  await expect(page.getByText("1111-2222-3333-4444")).toBeVisible();
  await expect(page.getByText("در انتظار ارسال رسید")).toBeVisible();
  await expect(page.getByText("شناسه تلاش پرداخت").locator("..")).toContainText("۳۲۱");
  expect(checkoutPayload).toEqual({ shippingMethodId: 3, accountId: 7 });
  expect(orderCreatedBeforeApproval).toBe(false);

  await page.locator('input[type="file"]').setInputFiles({
    name: "receipt-test.png",
    mimeType: "image/png",
    buffer: Buffer.from("browser-test-receipt"),
  });
  await page.getByRole("button", { name: "ثبت رسید برای بررسی" }).click();

  await expect(page.getByText(/رسید ثبت شد و برای بررسی مدیریت ارسال شد/)).toBeVisible();
  await expect(page.getByText("در انتظار بررسی رسید")).toBeVisible();
  expect(receiptWasSubmitted).toBe(true);
  expect(orderCreatedBeforeApproval).toBe(false);
});

