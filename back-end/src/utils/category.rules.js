export const getCategoryDeletionPlan = ({
  categoryId,
  productCount = 0,
  childCount = 0,
  moveProductsTo = null,
}) => {
  if (childCount > 0) {
    throw Object.assign(new Error("ابتدا زیرمجموعه‌ها را به گروه دیگری منتقل کنید."), {
      code: "CATEGORY_HAS_CHILDREN",
    });
  }
  if (productCount > 0) {
    const targetId = Number(moveProductsTo);
    if (!Number.isSafeInteger(targetId) || targetId < 1 || targetId === categoryId) {
      throw Object.assign(new Error("برای حذف این دسته‌بندی، ابتدا مقصد انتقال محصولات را انتخاب کنید."), {
        code: "CATEGORY_REASSIGN_REQUIRED",
        productCount,
      });
    }
    return { moveProductsTo: targetId };
  }
  return { moveProductsTo: null };
};
