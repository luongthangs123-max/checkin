// Worker chuyển tiếp API điểm danh `/api/*` về máy chủ dữ liệu thật
// (mặc định: bản Vercel đang chạy) và phục vụ trang tĩnh cho các đường dẫn khác.
//
// Cần `main = "worker.js"`, `[assets] binding = "ASSETS"` và
// `run_worker_first = ["/api/*"]` trong wrangler.toml — xem file cùng thư mục.

const DEFAULT_UPSTREAM = "https://tatniename2026.vercel.app";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      const upstreamBase = (env.UPSTREAM_URL || DEFAULT_UPSTREAM).replace(/\/+$/, "");
      const target = new URL(url.pathname + url.search, upstreamBase);

      // Chép nguyên method, header, body (kể cả ảnh base64 / POST roster).
      const hasBody = !["GET", "HEAD"].includes(request.method.toUpperCase());
      const headers = new Headers(request.headers);
      headers.delete("host");
      headers.delete("cf-connecting-ip");
      headers.delete("cf-ipcountry");
      headers.delete("cf-ray");
      headers.delete("cf-visitor");

      let upstreamResponse;
      try {
        upstreamResponse = await fetch(target.toString(), {
          method: request.method,
          headers,
          body: hasBody ? request.body : undefined,
          redirect: "manual",
        });
      } catch (error) {
        return Response.json(
          { ok: false, error: "Không kết nối được máy chủ dữ liệu", detail: String(error) },
          { status: 502 }
        );
      }

      // Trả nguyên status + body (JSON/HTML) về cho app/trang điểm danh.
      const responseHeaders = new Headers(upstreamResponse.headers);
      responseHeaders.delete("content-encoding");
      responseHeaders.delete("content-length");
      responseHeaders.set("access-control-allow-origin", "*");
      return new Response(upstreamResponse.body, {
        status: upstreamResponse.status,
        statusText: upstreamResponse.statusText,
        headers: responseHeaders,
      });
    }

    // Trang tĩnh (index.html, checkin.html, ảnh…).
    return env.ASSETS.fetch(request);
  },
};
