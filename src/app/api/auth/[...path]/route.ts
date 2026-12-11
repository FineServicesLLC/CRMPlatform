import { auth } from "@/lib/auth";

/**
 * The parts of the sign-in library that the browser talks to directly: only
 * starting a Google or Apple sign-in and the providers' return trips. Email
 * and password sign-in goes through a server action instead (see
 * src/lib/sign-in.ts), and every other library endpoint stays closed.
 */
const OPEN = [/^\/api\/auth\/sign-in\/social$/, /^\/api\/auth\/callback\/(google|apple)$/];

async function handle(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (!OPEN.some((pattern) => pattern.test(pathname))) return new Response("Not found", { status: 404 });
  return auth().handler(request);
}

export const GET = handle;
export const POST = handle;
