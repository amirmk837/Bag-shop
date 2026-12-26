import { or } from "@prisma/orm-postgres/orm-client";
import { db } from "../prisma/db.ts";

const productCollection = async (filters = {}) => {
  let query = db.orm.public.Product;
  let categoryIds;

  if (filters.categorySlug) {
    // Match the legacy behavior: selected category plus its direct children.
    const category = await db.orm.public.Category.whereUnique({ slug: filters.categorySlug })
      .include("children", (children) => children.select("id"))
      .first();

    categoryIds = category
      ? [category.id, ...category.children.map((child) => child.id)]
      : [-1];
  }

  return {
    query: applyProductFilters(query, filters, categoryIds),
    categoryIds,
  };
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

const getDiscountPercentProductIds = async (filters, categoryIds, page, limit) => {
  let query = db.sql.public.Product
    .select("id")
    .where((product, fns) =>
      fns.raw`${product.discountedPrice} IS NOT NULL`.returns("pg/bool@1"),
    );

  if (categoryIds) {
    query = query.where((product, fns) => fns.in(product.categoryId, categoryIds));
  }

  if (filters.search) {
    const pattern = `%${filters.search}%`;
    const field = filters.searchField || "all";

    if (field === "title") {
      query = query.where((product, fns) => fns.ilike(product.title, pattern));
    } else if (field === "brand") {
      query = query.where((product, fns) => fns.ilike(product.brand, pattern));
    } else {
      query = query.where((product, fns) =>
        fns.or(
          fns.ilike(product.title, pattern),
          fns.ilike(product.productCode, pattern),
          fns.ilike(product.brand, pattern),
        ),
      );
    }
  }

  const direction = filters.sortOrder === "asc" ? "asc" : "desc";
  const plan = query
    .orderBy(
      (product, fns) =>
        fns.raw`(${product.price} - ${product.discountedPrice})::numeric / ${product.price}`.returns("pg/numeric@1"),
      { direction },
    )
    .orderBy("id", { direction: "asc" })
    .limit(limit)
    .offset((page - 1) * limit)
    .build();

  const rows = await db.query(plan);
  return rows.map((row) => row.id);
};

/**
 * Read-only Prisma ORM 8 pilot for GET /api/products.
 * The discount-percent expression is intentionally executed by the typed
 * PostgreSQL SQL builder to preserve the legacy database-side ordering.
 */
export const getProductsWithPrisma8 = async (filters = {}) => {
  const { query, categoryIds } = await productCollection(filters);
  const hasPagination = filters.page !== undefined || filters.limit !== undefined;

  if (!hasPagination) {
    return withProductRelations(query)
      .orderBy((product) => product.id.asc())
      .all();
  }

  const page = filters.page ?? 1;
  const limit = filters.limit ?? 12;
  const offset = (page - 1) * limit;
  const usesDiscountPercentSort =
    filters.discountedOnly && filters.sortBy === "discountPercent";

  const ordered = filters.discountedOnly && filters.sortBy === "discountedPrice"
    ? query.orderBy([
        (product) => filters.sortOrder === "asc"
          ? product.discountedPrice.asc()
          : product.discountedPrice.desc(),
        (product) => product.id.asc(),
      ])
    : query.orderBy((product) => product.id.asc());

  const [items, aggregate] = await Promise.all([
    (async () => {
      if (!usesDiscountPercentSort) {
        return withProductRelations(ordered).limit(limit).offset(offset).all();
      }

      const ids = await getDiscountPercentProductIds(filters, categoryIds, page, limit);
      if (ids.length === 0) return [];

      const fetched = await withProductRelations(
        query.where((product) => product.id.in(ids)),
      ).all();
      const byId = new Map(fetched.map((product) => [product.id, product]));
      return ids.map((id) => byId.get(id)).filter(Boolean);
    })(),
    query.aggregate((aggregateQuery) => ({ total: aggregateQuery.count() })),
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
