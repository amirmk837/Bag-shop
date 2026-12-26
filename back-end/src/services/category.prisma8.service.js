import { db } from "../prisma/db.ts";

/**
 * Read-only Prisma ORM 8 pilot for the existing admin category list.
 * The response is normalized to the exact Prisma 7 service shape.
 */
export const getCategoriesWithPrisma8 = async () => {
  const rows = await db.orm.public.Category
    .orderBy([(category) => category.sortOrder.asc(), (category) => category.name.asc()])
    .select(
      "id",
      "name",
      "slug",
      "image",
      "parentId",
      "sortOrder",
      "createdAt",
      "updatedAt",
    )
    .include("parent", (parent) => parent.select("id", "name", "slug"))
    .include("children", (children) =>
      children
        .orderBy([(child) => child.sortOrder.asc(), (child) => child.name.asc()])
        .select("id", "name", "slug", "image", "parentId", "sortOrder"),
    )
    .include("products", (products) => products.count())
    .all();

  return rows.map(({ products, children, ...category }) => ({
    ...category,
    children,
    _count: {
      products,
      children: children.length,
    },
  }));
};

export const closeCategoryPrisma8Client = () => db.close();
