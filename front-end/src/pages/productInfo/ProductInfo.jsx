import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import ImageThumbnails from "../../components/ImageThumbnails";
import ProductImage from "../../productsTable/components/ProductImage";
import ProductDetails from "./ProductsDetail";
import { getProductByCode } from "../../services/api";
import BackPage from "../../components/BackPage";
import ProductComments from "../../components/ProductComments";
import SeoHead from "../../components/SeoHead";

const toAbsoluteSeoImageUrl = (value) => {
  try {
    if (!value) return null;
    const url = new URL(value, "https://persoona.ir");
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
};

const ProductInfoes = () => {
  const { id } = useParams();

  const [product, setProduct] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeImage, setActiveImage] = useState(0);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    let cancelled = false;

    const loadProduct = async () => {
      try {
        setLoading(true);
        setError("");
        setProduct(null);
        setActiveImage(0);

        const data = await getProductByCode(id);

        if (cancelled) return;

        if (!data) {
          setError("محصول پیدا نشد");
          return;
        }

        setProduct(data);
      } catch (error) {
        if (cancelled) return;

        console.error("Product detail error:", error);
        setError("خطا در دریافت محصول");
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadProduct();

    return () => {
      cancelled = true;
    };
  }, [id, retryKey]);

  const images = Array.isArray(product?.url)
    ? product.url.filter(Boolean)
    : product?.url
      ? [product.url]
      : [];

  const originalPriceForSeo = Number(product?.price);
  const discountedPriceForSeo = Number(product?.discountedPrice);
  const finalPriceForSeo =
    Number.isSafeInteger(discountedPriceForSeo) &&
    discountedPriceForSeo > 0 &&
    discountedPriceForSeo < originalPriceForSeo
      ? discountedPriceForSeo
      : originalPriceForSeo;
  const seoImages = images.map(toAbsoluteSeoImageUrl).filter(Boolean);
  const hasValidSeoPrice = Number.isSafeInteger(finalPriceForSeo) && finalPriceForSeo > 0;

  const nextImage = () => {
    if (images.length <= 1) return;

    setActiveImage((current) => (current + 1) % images.length);
  };

  const prevImage = () => {
    if (images.length <= 1) return;

    setActiveImage((current) => (current - 1 + images.length) % images.length);
  };

  const selectImage = (index) => {
    setActiveImage(index);
  };

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center bg-transparent px-4">
        <p className="text-xl text-zinc-400">در حال دریافت محصول...</p>
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center bg-transparent px-4">
        <div className="flex flex-col items-center gap-5 text-center">
          <p className="text-xl text-zinc-400">{error || "محصول پیدا نشد"}</p>
          {error && error !== "محصول پیدا نشد" && (
            <button
              type="button"
              onClick={() => setRetryKey((current) => current + 1)}
              className="rounded-xl border border-zinc-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-white/10"
            >
              تلاش دوباره
            </button>
          )}
          <BackPage fallback="/" />
        </div>
      </div>
    );
  }

  return (
    <div
      className="w-full bg-transparent px-3 py-5 text-white sm:px-5 sm:py-7"
      dir="rtl"
    >
      <SeoHead
        type="product"
        title={`${product.title || product.productCode} | ${product.brand || "کیف و کوله‌پشتی"} | Persoona`}
        description={(product.description || `خرید ${product.title || product.productCode} از فروشگاه Persoona.`).replace(/\s+/g, " ").trim().slice(0, 300)}
        path={`/product/${encodeURIComponent(product.productCode)}`}
        image={images[0]}
        structuredData={{
          "@context": "https://schema.org",
          "@type": "Product",
          name: product.title || product.productCode,
          description: (product.description || `خرید ${product.title || product.productCode} از فروشگاه Persoona.`).replace(/\s+/g, " ").trim().slice(0, 500),
          sku: product.productCode,
          ...(product.brand ? { brand: { "@type": "Brand", name: product.brand } } : {}),
          ...(seoImages.length ? { image: seoImages } : {}),
          ...(hasValidSeoPrice ? {
            offers: {
              "@type": "Offer",
              url: `https://persoona.ir/product/${encodeURIComponent(product.productCode)}`,
              priceCurrency: "IRR",
              price: String(Math.round(finalPriceForSeo * 10)),
              availability: Number(product.count) > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
              itemCondition: "https://schema.org/NewCondition"
            }
          } : {})
        }}
      />
      <div className="mx-auto max-w-5xl">
        <div className="mb-4"><BackPage fallback="/" /></div>
        <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl sm:rounded-[32px]">
          <div className="grid md:grid-cols-2">
            {/* گالری تصاویر */}
            <div
              className="
                theme-media-surface relative flex min-h-[320px] flex-col
                items-center justify-center overflow-hidden
                bg-gradient-to-br from-zinc-900 via-zinc-800 to-black
                p-4 sm:min-h-[420px] sm:p-6
                md:min-h-[460px] md:p-7
              "
            >
              <div className="pointer-events-none absolute h-52 w-52 rounded-full bg-white/5 blur-3xl sm:h-80 sm:w-80" />

              {images.length > 0 ? (
                <>
                  <ProductImage
                    image={images[activeImage]}
                    title={product.title}
                    id={product.productCode ?? product.id}
                    loading="eager"
                    fetchPriority="high"
                    onNext={nextImage}
                    onPrev={prevImage}
                  />

                  <ImageThumbnails
                    images={images}
                    activeImage={activeImage}
                    onSelect={selectImage}
                    position="bottom-3 sm:bottom-5 md:bottom-8"
                    w="w-14 sm:w-16 md:w-20"
                    h="h-10 sm:h-12 md:h-14"
                  />
                </>
              ) : (
                <span className="relative text-zinc-500">تصویر موجود نیست</span>
              )}
            </div>

            {/* اطلاعات محصول */}
            <ProductDetails product={product} />
          </div>
        </div>
        {Array.isArray(product.specifications) && product.specifications.some((item) => item?.name && item?.value) && (
          <section className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900 p-5 sm:rounded-3xl sm:p-7">
            <h2 className="text-xl font-bold text-white">مشخصات محصول</h2>
            <dl className="mt-4 grid gap-3 sm:grid-cols-2">
              {product.specifications.filter((item) => item?.name && item?.value).map((item, index) => (
                <div key={index} className="flex min-w-0 items-start justify-between gap-4 rounded-xl border border-white/5 bg-white/[0.025] px-4 py-3">
                  <dt className="text-sm text-zinc-400">{item.name}</dt>
                  <dd className="break-words text-left text-sm font-semibold text-zinc-100">{item.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        
        <ProductComments key={product.productCode ?? product.id} productCode={product.productCode ?? product.id} />
      </div>
    </div>
  );
};

export default ProductInfoes;
