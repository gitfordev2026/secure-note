// Wrapper to inject Turbopack __name polyfill into HTML responses
import { handleCdnCgiImageRequest, handleImageRequest, isCdnCgiImageRequest } from "./.open-next/cloudflare/images.js";
import { runWithCloudflareRequestContext } from "./.open-next/cloudflare/init.js";
import { maybeGetSkewProtectionResponse } from "./.open-next/cloudflare/skew-protection.js";
import { handler as middlewareHandler } from "./.open-next/middleware/handler.mjs";
export { DOQueueHandler } from "./.open-next/.build/durable-objects/queue.js";
export { DOShardedTagCache } from "./.open-next/.build/durable-objects/sharded-tag-cache.js";
export { BucketCachePurge } from "./.open-next/.build/durable-objects/bucket-cache-purge.js";

const POLYFILL_SCRIPT = `<script id="turbopack-polyfill">// Turbopack __name polyfill for Cloudflare Workers
if (typeof window !== "undefined" && typeof window.__name === "undefined") {
  window.__name = function(target, value) {
    try { Object.defineProperty(target, "name", { value, configurable: true }); } catch (e) {}
    return target;
  };
}
</script>`;

async function injectPolyfill(html) {
  // Inject the polyfill script right after <head>
  return html.replace('<head>', '<head>' + POLYFILL_SCRIPT);
}

export default {
  async fetch(request, env, ctx) {
    return runWithCloudflareRequestContext(request, env, ctx, async () => {
      const response = maybeGetSkewProtectionResponse(request);
      if (response) {
        return response;
      }
      const url = new URL(request.url);
      if (isCdnCgiImageRequest(url, request.headers)) {
        return handleCdnCgiImageRequest(url, env);
      }
      if (url.pathname === `${globalThis.__NEXT_BASE_PATH__}/_next/image${globalThis.__TRAILING_SLASH__ ? "/" : ""}`) {
        return await handleImageRequest(url, request.headers, env);
      }
      const reqOrResp = await middlewareHandler(request, env, ctx);
      if (reqOrResp instanceof Response) {
        return reqOrResp;
      }
      const { handler } = await import("./.open-next/server-functions/default/handler.mjs");
      const response2 = await handler(reqOrResp, env, ctx, request.signal);
      
      // Inject polyfill into HTML responses
      const contentType = response2.headers.get("content-type") || "";
      if (contentType.includes("text/html")) {
        const html = await response2.text();
        const modifiedHtml = await injectPolyfill(html);
        return new Response(modifiedHtml, {
          status: response2.status,
          statusText: response2.statusText,
          headers: response2.headers,
        });
      }
      
      return response2;
    });
  },
};
