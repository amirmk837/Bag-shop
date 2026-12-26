import prisma from "../config/prisma.js";

const include = {
  category: true,
  colorStocks: {
    orderBy: { id: "asc" },
    select: { id: true, color: true, count: true },
  },
};

/**
 * Experimental Prisma 7 alternative for category product reads.
 * Replaces the preliminary Category lookup + Product query with a single
 * relation-filtered Product query. Kept isolated from production routes.
 */
export const getProductsWithCategoryRelation = async (filters = {}) => {
  const conditions = [];

  if (filters.categorySlug) {
    conditions.push({
      category: {
        is: {
          OR: [
            { slug: filters.categorySlug },
            { parent: { is: { slug: filters.categorySlug } } },
          ],
        },
      },
    });
  }

  if (filters.discountedOnly) {
    conditions.push({ discountedPrice: { not: null } });
  }

  if (filters.search) {
    const searchField = filters.searchField || "all";
    if (searchField === "title") {
      conditions.push({ title: { contains: filters.search, mode: "insensitive" } });
    } else if (searchField === "brand") {
      conditions.push({ brand: { contains: filters.search, mode: "insensitive" } });
    } else {
      conditions.push({
        OR: [
          { title: { contains: filters.search, mode: "insensitive" } },
          { productCode: { contains: filters.search, mode: "insensitive" } },
          { brand: { contains: filters.search, mode: "insensitive" } },
        ],
      });
    }
  }

  const where = conditions.length ? { AND: conditions } : undefined;
  const hasPagination = filters.page !== undefined || filters.limit !== undefined;
  if (!hasPagination) {
    return prisma.product.findMany({ where, include, orderBy: { id: "asc" } });
  }

  const page = filters.page ?? 1;
  const limit = filters.limit ?? 12;
  const [items, total] = await Promise.all([
    prisma.product.findMany({
      where,
      include,
      orderBy: { id: "asc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.product.count({ where }),
  ]);

  return {
    items,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    hasMore: page * limit < total,
  };
};
