import { test, expect } from "@playwright/test";

const reviewItem = {
  id: 654,
  checkoutAttemptId: 321,
  status: "PENDING",
  payment: {
    id: 987,
    orderId: null,
    amountRial: 1500000,
    status: "REQUESTED",
    order: { user: { username: "staging-bank-transfer-customer" } },
  },
  checkoutAttempt: { status: "REQUESTED" },
  receiptAvailable: true,
  customerNote: "رسید آزمایشی برای بررسی گردش کار مدیریت",
  bankNameSnapshot: "بانک آزمایشی",
  accountHolderSnapshot: "Persoona Test",
  cardNumberSnapshot: "1111-2222-3333-4444",
};

async function mockAdminWorkspace(page) {
  await page.route("**/api/auth/me", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        user: {
          id: 9102,
          username: "bank-transfer-review-test",
          role: "ADMIN_STAFF",
          permissions: ["RECONCILE_PAYMENTS"],
        },
      }),
    });
  });

  await page.route("**/api/admin/bank-transfers/accounts", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, items: [] }),
    });
  });

  await page.route("**/api/admin/bank-transfers/settings", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        data: { reviewHoursText: "بررسی رسیدها در ساعات کاری" },
      }),
    });
  });

  await page.route("**/api/admin/notifications**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: [], unreadCount: 0 }),
    });
  });
}

test("admin can approve a card-transfer checkout and create its order only after review", async ({ page }) => {
  let queueVisible = true;
  let reviewPayload = null;
  let reviewRequests = 0;

  await mockAdminWorkspace(page);

  await page.route("**/api/admin/bank-transfers/review-queue?*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        items: queueVisible ? [reviewItem] : [],
        pagination: { page: 1, pageSize: 20, total: queueVisible ? 1 : 0, totalPages: 1 },
      }),
    });
  });

  await page.route("**/api/admin/bank-transfers/review-checkouts/654", async (route) => {
    reviewRequests += 1;
    expect(route.request().method()).toBe("POST");
    reviewPayload = route.request().postDataJSON();
    queueVisible = false;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        data: { submissionId: 654, checkoutAttemptId: 321, paymentStatus: "PAID", orderId: 901 },
      }),
    });
  });

  await page.goto("/admin/bank-transfers");
  await expect(page.getByRole("heading", { name: "مدیریت کارت‌به‌کارت" })).toBeVisible();
  await expect(page.getByText("staging-bank-transfer-customer")).toBeVisible();
  await expect(page.getByText("#۳۲۱ — سفارش هنوز ایجاد نشده")).toBeVisible();
  await expect(page.getByRole("button", { name: "تأیید پرداخت" })).toBeVisible();

  await page.getByRole("button", { name: "تأیید پرداخت" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "تأیید نهایی رسید پرداخت" })).toBeVisible();
  await expect(dialog.getByText(/سفارش هنوز ساخته نشده/)).toBeVisible();
  await dialog.getByRole("button", { name: "بله، پرداخت تأیید شود" }).click();

  await expect(page.getByRole("status")).toContainText("پرداخت تأیید شد و سفارش ثبت شد.");
  await expect(page.getByText("درخواستی برای نمایش وجود ندارد.")).toBeVisible();
  expect(reviewRequests).toBe(1);
  expect(reviewPayload).toEqual({ decision: "APPROVE", reason: "" });
});

test("admin must provide a rejection reason before rejecting a card-transfer receipt", async ({ page }) => {
  let queueVisible = true;
  let reviewPayload = null;
  let reviewRequests = 0;

  await mockAdminWorkspace(page);

  await page.route("**/api/admin/bank-transfers/review-queue?*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        items: queueVisible ? [reviewItem] : [],
        pagination: { page: 1, pageSize: 20, total: queueVisible ? 1 : 0, totalPages: 1 },
      }),
    });
  });

  await page.route("**/api/admin/bank-transfers/review-checkouts/654", async (route) => {
    reviewRequests += 1;
    expect(route.request().method()).toBe("POST");
    reviewPayload = route.request().postDataJSON();
    queueVisible = false;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        data: { submissionId: 654, checkoutAttemptId: 321, paymentStatus: "REJECTED", orderId: null },
      }),
    });
  });

  await page.goto("/admin/bank-transfers");
  await expect(page.getByRole("heading", { name: "مدیریت کارت‌به‌کارت" })).toBeVisible();
  await expect(page.getByRole("button", { name: "رد رسید" })).toBeVisible();

  await page.getByRole("button", { name: "رد رسید" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "رد نهایی رسید پرداخت" })).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "بله، رسید رد شود" });
  await expect(confirm).toBeDisabled();

  await dialog.getByLabel("علت رد").fill("مبلغ واریزی با مبلغ پرداخت مطابقت ندارد.");
  await expect(confirm).toBeEnabled();
  await confirm.click();

  await expect(page.getByRole("status")).toContainText("رسید رد شد؛ مشتری می‌تواند رسید اصلاح‌شده ارسال کند.");
  await expect(page.getByText("درخواستی برای نمایش وجود ندارد.")).toBeVisible();
  expect(reviewRequests).toBe(1);
  expect(reviewPayload).toEqual({
    decision: "REJECT",
    reason: "مبلغ واریزی با مبلغ پرداخت مطابقت ندارد.",
  });
});
