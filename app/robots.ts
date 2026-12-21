import type { MetadataRoute } from "next";

/** Private auth app: keep every route out of search engines. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      disallow: "/",
    },
  };
}
