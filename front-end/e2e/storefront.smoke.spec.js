import { test, expect } from "@playwright/test";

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
  await expect(page.getByRole("heading", { name: "برای مشاهده سبد خرید وارد حساب شوید" })).toBeVisible();
  await expect(page.getByRole("link", { name: "ورود به حساب" })).toHaveAttribute("href", "/login");
});
