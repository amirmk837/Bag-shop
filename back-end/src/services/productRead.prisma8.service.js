import { db } from "../prisma/db.ts";

/**
 * Read-only Prisma ORM 8 pilot for the product detail lookup.
 * BigInt prices remain BigInt values; conversion belongs at the API boundary.
 */
export const getProductByCodeWithPrisma8 = async (productCode) => {
  const product = await db.orm.public.Product
    .whereUnique({ productCode })
    .include("category")
    .include("colorStocks", (stocks) =>
      stocks
        .orderBy((stock) => stock.id.asc())
        .select("id", "color", "count"),
    )
    .first();

  return product;
};

export const closeProductPrisma8Client = () => db.close();
