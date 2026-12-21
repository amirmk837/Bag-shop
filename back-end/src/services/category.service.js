import prisma from "../config/prisma.js";
const fail=(code,message)=>Object.assign(new Error(message),{code});
const select={id:true,name:true,slug:true,image:true,parentId:true,sortOrder:true,createdAt:true,updatedAt:true,parent:{select:{id:true,name:true,slug:true}},children:{orderBy:[{sortOrder:"asc"},{name:"asc"}],select:{id:true,name:true,slug:true,image:true,parentId:true,sortOrder:true}},_count:{select:{products:true,children:true}}};
export const getCategories=()=>prisma.category.findMany({orderBy:[{sortOrder:"asc"},{name:"asc"}],select});
const validateParent=async(parentId,categoryId=null)=>{if(parentId==null)return;if(parentId===categoryId)throw fail("CATEGORY_INVALID_PARENT","یک دسته‌بندی نمی‌تواند والد خودش باشد.");const parent=await prisma.category.findUnique({where:{id:parentId},select:{id:true,parentId:true}});if(!parent)throw fail("CATEGORY_PARENT_NOT_FOUND","دسته‌بندی مادر پیدا نشد.");if(parent.parentId!==null)throw fail("CATEGORY_MAX_DEPTH","ساختار دسته‌بندی فقط تا دو سطح پشتیبانی می‌شود.");};
export const createCategory=async(data)=>{await validateParent(data.parentId??null);return prisma.category.create({data:{...data,parentId:data.parentId??null,sortOrder:data.sortOrder??0},select});};
export const updateCategory=async(id,data)=>{const current=await prisma.category.findUnique({where:{id},select:{id:true,_count:{select:{children:true}}}});if(!current)throw fail("P2025","دسته‌بندی پیدا نشد.");if(Object.hasOwn(data,"parentId")){if(current._count.children>0&&data.parentId!==null)throw fail("CATEGORY_HAS_CHILDREN","گروه دارای زیرمجموعه را نمی‌توان به زیرمجموعه تبدیل کرد.");await validateParent(data.parentId,id);}return prisma.category.update({where:{id},data,select});};
export const deleteCategory = async (id, moveProductsTo = null) =>
  prisma.$transaction(async (tx) => {
    const category = await tx.category.findUnique({
      where: { id },
      select: { id: true, _count: { select: { products: true, children: true } } },
    });
    if (!category) throw fail("CATEGORY_NOT_FOUND", "دسته‌بندی پیدا نشد.");
    if (category._count.children > 0) {
      throw fail("CATEGORY_HAS_CHILDREN", "ابتدا زیرمجموعه‌ها را به گروه دیگری منتقل کنید.");
    }

    if (category._count.products > 0) {
      const targetId = Number(moveProductsTo);
      if (!Number.isSafeInteger(targetId) || targetId < 1 || targetId === id) {
        const error = fail("CATEGORY_REASSIGN_REQUIRED", "برای حذف این دسته‌بندی، ابتدا مقصد انتقال محصولات را انتخاب کنید.");
        error.productCount = category._count.products;
        throw error;
      }
      const target = await tx.category.findUnique({
        where: { id: targetId },
        select: { id: true },
      });
      if (!target) throw fail("CATEGORY_TARGET_NOT_FOUND", "دسته‌بندی مقصد پیدا نشد.");
      await tx.product.updateMany({
        where: { categoryId: id },
        data: { categoryId: targetId },
      });
    }

    return tx.category.delete({ where: { id } });
  });
