import { releaseStock } from "./stock.service.js";

const createOrderError = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

// Atomically claim and release every reserved item exactly once per order cycle.
export const releaseOrderStockOnce = async (tx, order, findProduct = null) => {
  if (!order || !Number.isSafeInteger(order.id) || order.id < 1) {
    throw createOrderError(400, "اطلاعات سفارش برای آزادسازی موجودی معتبر نیست.");
  }

  const claimed = await tx.order.updateMany({
    where: { id: order.id, stockReleasedAt: null },
    data: { stockReleasedAt: new Date() },
  });

  if (claimed.count !== 1) {
    throw createOrderError(409, "موجودی این سفارش قبلاً آزاد شده یا وضعیت آن تغییر کرده است.");
  }

  for (const item of order.items ?? []) {
    let product = findProduct ? await findProduct(tx, item) : null;
    if (!findProduct && item.productId) {
      product = await tx.product.findUnique({ where: { id: item.productId }, select: { id: true } });
    }
    if (!product && item.productCode) {
      product = await tx.product.findFirst({ where: { productCode: item.productCode }, select: { id: true } });
    }
    if (!product) {
      throw createOrderError(409, "محصول «" + item.title + "» پیدا نشد؛ آزادسازی موجودی کامل نشد.");
    }
    await releaseStock(tx, { productId: product.id, color: item.color || "", quantity: item.quantity });
  }
};
