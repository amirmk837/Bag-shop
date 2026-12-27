const normalizeAddress = (address) => ({
  recipientName: address?.recipientName ?? "",
  recipientPhone: address?.recipientPhone ?? "",
  province: address?.province ?? "",
  city: address?.city ?? "",
  addressLine: address?.addressLine ?? "",
  postalCode: address?.postalCode ?? "",
  plateNumber: address?.plateNumber ?? "",
  unitNumber: address?.unitNumber ?? "",
});

const normalizeOrderAddress = (order) => ({
  recipientName: order?.shippingRecipientName ?? "",
  recipientPhone: order?.shippingRecipientPhone ?? "",
  province: order?.shippingProvince ?? "",
  city: order?.shippingCity ?? "",
  addressLine: order?.shippingAddressLine ?? "",
  postalCode: order?.shippingPostalCode ?? "",
  plateNumber: order?.shippingPlateNumber ?? "",
  unitNumber: order?.shippingUnitNumber ?? "",
});

const normalizeItems = (items, fromCart = false) => (items || [])
  .map((item) => ({
    productId: item.productId ?? null,
    color: item.color ?? "",
    quantity: item.quantity,
    unitPrice: String(fromCart
      ? (item.product?.discountedPrice ?? item.product?.price ?? "")
      : item.unitPrice ?? ""),
  }))
  .sort((a, b) =>
    (a.productId ?? 0) - (b.productId ?? 0) ||
    a.color.localeCompare(b.color) ||
    a.quantity - b.quantity ||
    a.unitPrice.localeCompare(b.unitPrice),
  );

/**
 * Check a replay against the immutable order snapshot. An empty cart is normal
 * after successful checkout; a non-empty cart must still match the original
 * products, variants, quantities and server-side prices.
 */
export const isCheckoutReplayCompatible = async (tx, userId, order) => {
  if (!order) return false;

  const address = await tx.userAddress.findUnique({
    where: { userId },
    select: {
      recipientName: true,
      recipientPhone: true,
      province: true,
      city: true,
      addressLine: true,
      postalCode: true,
      plateNumber: true,
      unitNumber: true,
    },
  });

  if (JSON.stringify(normalizeAddress(address)) !== JSON.stringify(normalizeOrderAddress(order))) {
    return false;
  }

  const cart = await tx.cart.findUnique({
    where: { userId },
    select: {
      items: {
        select: {
          productId: true,
          color: true,
          quantity: true,
          product: { select: { price: true, discountedPrice: true } },
        },
      },
    },
  });

  if (!cart?.items?.length) return true;

  return JSON.stringify(normalizeItems(cart.items, true)) ===
    JSON.stringify(normalizeItems(order.items, false));
};
