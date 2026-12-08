import type { Served } from "./media";

/**
 * Sends a stored file to a browser. The kind was decided from the file's own
 * bytes when it was uploaded, and the browser is told not to second-guess it
 * or run anything inside it.
 */
export function mediaResponse(file: Served, options: { download: boolean; cache: string }): Response {
  const safeName = file.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(file.bytes as BodyInit, {
    headers: {
      "Content-Type": file.contentType,
      "Content-Length": String(file.bytes.byteLength),
      "Content-Disposition": `${options.download ? "attachment" : "inline"}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "Cache-Control": options.cache,
      "X-Robots-Tag": "noindex",
    },
  });
}
