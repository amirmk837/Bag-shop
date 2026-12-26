import { or } from "@prisma/orm-postgres/orm-client";
import { db } from "../prisma/db.ts";

const productCollection = (filters = {}) => {
  let query = db.orm.public.Product;

  if (filters.categorySlug) {
    // Match the legacy behavior: selected category plus its direct children.
    return db.orm.public.Category.whereUnique({ slug: filters.categorySlug })
      .include("children", (children) => children.select("id"))
      .first()
      .then((category) => {
        const ids = category
          ? [category.id, ...category.children.map((child) => child.id)]
          : [-1];
        return applyProductFilters(query, filters, ids);
      });
  }

  return Promise.resolve(applyProductFilters(query, filters));
};

const applyProductFilters = (initialQuery, filters, categoryIds) => {
  let query = initialQuery;

  if (categoryIds) {
    query = query.where((product) => product.categoryId.in(categoryIds));
  }

  if (filters.discountedOnly) {
    query = query.where((product) => product.discountedPrice.isNotNull());
  }

  if (filters.search) {
    const pattern = `%${filters.search}%`;
    const field = filters.searchField || "all";

    if (field === "title") {
      query = query.where((product) => product.title.ilike(pattern));
    } else if (field === "brand") {
      query = query.where((product) => product.brand.ilike(pattern));
    } else {
      query = query.where((product) =>
        or(
          product.title.ilike(pattern),
          product.productCode.ilike(pattern),
          product.brand.ilike(pattern),
        ),
      );
    }
  }

  return query;
};

const withProductRelations = (query) =>
  query
    .include("category")
    .include("colorStocks", (stocks) =>
      stocks
        .orderBy((stock) => stock.id.asc())
        .select("id", "color", "count"),
    );

/**
 * Read-only Prisma ORM 8 pilot for GET /api/products.
 * discountPercent ordering intentionally remains out of scope until the
 * typed SQL query-builder parity test is added; no in-memory approximation.
 */
export const getProductsWithPrisma8 = async (filters = {}) => {
  if (
    filters.discountedOnly &&
    filters.sortBy === "discountPercent"
  ) {
    const error = new Error("Prisma 8 discount-percent ordering requires the SQL query-builder pilot.");
    error.code = "PRISMA8_PILOT_UNSUPPORTED_SORT";
    throw error;
  }

  const query = await productCollection(filters);
  const hasPagination = filters.page !== undefined || filters.limit !== undefined;

  if (!hasPagination) {
    return withProductRelations(query)
      .orderBy((product) => product.id.asc())
      .all();
  }

  const page = filters.page ?? 1;
  const limit = filters.limit ?? 12;
  const offset = (page - 1) * limit;

  const ordered = filters.discountedOnly && filters.sortBy === "discountedPrice"
    ? query.orderBy([
        (product) => filters.sortOrder === "asc"
          ? product.discountedPrice.asc()
          : product.discountedPrice.desc(),
        (product) => product.id.asc(),
      ])
    : query.orderBy((product) => product.id.asc());

  const [items, aggregate] = await Promise.all([
    withProductRelations(ordered).limit(limit).offset(offset).all(),
    query.aggregate((agg) => ({ total: agg.count() })),
  ]);

  const total = aggregate.total;
  return {
    items,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    hasMore: page * limit < total,
  };
};

export const closeProductPrisma8Client = () => db.close();
