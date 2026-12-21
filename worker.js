// Worker chuyển tiếp API điểm danh `/api/*` về máy chủ dữ liệu thật
// (mặc định: bản Vercel đang chạy) và phục vụ trang tĩnh cho các đường dẫn khác.
//
// Cần `main = "worker.js"`, `[assets] binding = "ASSETS"` và
// `run_worker_first = ["/api/*"]` trong wrangler.toml — xem file cùng thư mục.

const DEFAULT_UPSTREAM = "https://tatniename2026.vercel.app";
const DEFAULT_APPS_SCRIPT =
  "https://script.google.com/macros/s/AKfycbwlK9exghacPgI58LkRsgDLDbrR3ooQ1rw5SKn3zvgm137duIzFJ5CSmsyyHdii6JSYxg/exec";

// Các API có thể mang ảnh lớn (5 MB → base64 ~6,7 MB): gửi thẳng Apps Script,
// không qua Vercel (Vercel từ chối body > 4,5 MB).
const APPS_SCRIPT_PATHS = new Set([
  "/api/checkin",
  "/api/photo",
  "/api/photos-batch",
  "/api/photo-consume",
]);

// Dựng URL Apps Script `?path=api/...&…` cho cùng đường dẫn API hiện tại.
function appsScriptTarget(url, env) {
  const appsScript = (env.APPS_SCRIPT_URL || DEFAULT_APPS_SCRIPT).replace(/\/+$/, "");
  const target = new URL(appsScript);
  const params = new URLSearchParams(url.search);
  params.set("path", url.pathname.replace(/^\/+/, ""));
  target.search = params.toString();
  return target.toString();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (APPS_SCRIPT_PATHS.has(url.pathname)) {
      const appsScript = (env.APPS_SCRIPT_URL || DEFAULT_APPS_SCRIPT).replace(/\/+$/, "");
      const target = new URL(appsScript);
      const incoming = new URLSearchParams(url.search);
      incoming.set("path", url.pathname.replace(/^\/+/, ""));
      target.search = incoming.toString();

      const hasBody = !["GET", "HEAD"].includes(request.method.toUpperCase());
      const headers = new Headers(request.headers);
      headers.delete("host");
      headers.delete("cf-connecting-ip");
      headers.delete("cf-ipcountry");
      headers.delete("cf-ray");
      headers.delete("cf-visitor");
      // Apps Script nhận JSON trong postData.contents; text/plain tránh CORS.
      if (hasBody) headers.set("content-type", "text/plain;charset=utf-8");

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
          { ok: false, error: "Không kết nối được Apps Script", detail: String(error) },
          { status: 502 }
        );
      }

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

      // Vercel lỗi/mất kết nối → hỏi thẳng Apps Script (chỉ với GET để không
      // gửi trùng dữ liệu POST). Nhờ vậy trang/app vẫn đồng bộ khi một bên lỗi.
      const fallbackToAppsScript = async (reason) => {
        if (hasBody) {
          return Response.json(
            { ok: false, error: "Không kết nối được máy chủ dữ liệu", detail: String(reason || "") },
            { status: 502, headers: { "access-control-allow-origin": "*" } }
          );
        }
        try {
          const fallback = await fetch(appsScriptTarget(url, env), {
            method: request.method,
            redirect: "manual",
          });
          const fallbackHeaders = new Headers(fallback.headers);
          fallbackHeaders.delete("content-encoding");
          fallbackHeaders.delete("content-length");
          fallbackHeaders.set("access-control-allow-origin", "*");
          return new Response(fallback.body, {
            status: fallback.status,
            statusText: fallback.statusText,
            headers: fallbackHeaders,
          });
        } catch (fallbackError) {
          return Response.json(
            { ok: false, error: "Không kết nối được máy chủ dữ liệu", detail: String(fallbackError) },
            { status: 502, headers: { "access-control-allow-origin": "*" } }
          );
        }
      };

      let upstreamResponse;
      try {
        upstreamResponse = await fetch(target.toString(), {
          method: request.method,
          headers,
          body: hasBody ? request.body : undefined,
          redirect: "manual",
        });
      } catch (error) {
        return fallbackToAppsScript(error);
      }

      if (upstreamResponse.status >= 500) {
        return fallbackToAppsScript(`vercel-${upstreamResponse.status}`);
      }

      // Trả nguyên status + body (JSON/HTML) về cho app/trang điểm danh.
      const responseHeaders = new Headers(upstreamResponse.headers);
      responseHeaders.delete("content-encoding");
      responseHeaders.delete("content-length");
      responseHeaders.set("access-control-allow-origin", "*");

      // `/api/ip` trên Vercel trả publicUrl theo host của Vercel — sửa lại
      // thành link Worker để mã QR trên trang điểm danh không trỏ về Vercel.
      if (url.pathname === "/api/ip" && upstreamResponse.ok) {
        try {
          const data = await upstreamResponse.json();
          data.publicUrl = `${url.origin}/checkin.html`;
          return new Response(JSON.stringify(data), {
            status: 200,
            headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" },
          });
        } catch (error) {
          return new Response(
            JSON.stringify({ ip: "", publicUrl: `${url.origin}/checkin.html` }),
            { status: 200, headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" } }
          );
        }
      }

      return new Response(upstreamResponse.body, {
        status: upstreamResponse.status,
        statusText: upstreamResponse.statusText,
        headers: responseHeaders,
      });
    }

    // `/checkin.html` không có file tĩnh trên Worker (trang nằm ở gốc `/`):
    // phục vụ luôn trang gốc để link .../checkin.html cũng mở được.
    if (url.pathname === "/checkin.html") {
      const rootUrl = new URL("/", url);
      return env.ASSETS.fetch(new Request(rootUrl.toString(), request));
    }

    // Trang tĩnh (index.html, ảnh…).
    return env.ASSETS.fetch(request);
  },
};
