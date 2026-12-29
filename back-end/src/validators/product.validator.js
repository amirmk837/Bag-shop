import { z } from "zod";

const colorSchema = z.preprocess((value) => {
  if (typeof value !== "string") return value;

  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}, z.string().nullable().optional());

// ابتدا اسکیمای رنگ و موجودی تعریف می‌شود
const colorStockSchema = z.object({
  color: z.string().trim().min(1).max(50),
  count: z.number().int().min(0).max(1000000),
});

// سپس اسکیمای محصول از آن استفاده می‌کند
const productFields = z.object({
  productCode: z.string().min(1, "کد محصول الزامی است"),

  title: z.string().min(1, "عنوان محصول الزامی است"),

  categoryId: z.number().int().positive("دسته‌بندی معتبر نیست"),

  count: z.number().int().nonnegative("موجودی نمی‌تواند منفی باشد"),

  color: colorSchema,

  price: z.number().int().positive("قیمت باید بیشتر از صفر باشد").refine(Number.isSafeInteger, "قیمت باید عدد صحیح امن باشد"),
  discountedPrice: z.number().int().positive().refine(Number.isSafeInteger, "قیمت تخفیف‌خورده باید عدد صحیح امن باشد").nullable().optional(),

  description: z.string().nullable().optional(),

  specifications: z.array(z.object({
    name: z.string().trim().min(1).max(80),
    value: z.string().trim().min(1).max(300),
  }).strict()).max(30).optional(),

  images: z.array(z.string()),

  colorStocks: z.array(colorStockSchema).max(30).optional(),
});

const validateDiscount = (schema) => schema.superRefine((data, ctx) => {
  if (data.discountedPrice != null && data.discountedPrice >= data.price) {
    ctx.addIssue({ code: "custom", path: ["discountedPrice"], message: "قیمت تخفیف‌خورده باید کمتر از قیمت اصلی باشد." });
  }
  const names = new Set();
  for (const [index, item] of (data.specifications || []).entries()) {
    const normalized = item.name.toLocaleLowerCase();
    if (names.has(normalized)) {
      ctx.addIssue({ code: "custom", path: ["specifications", index, "name"], message: "نام ویژگی نباید تکراری باشد." });
    }
    names.add(normalized);
  }
});

const productSchema = validateDiscount(productFields);

const updateProductSchema = validateDiscount(productFields.omit({
  productCode: true,
}));

export { productSchema, updateProductSchema, colorStockSchema };
