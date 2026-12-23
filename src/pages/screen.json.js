import { screenJson } from "../lib/screenData.mjs";

export function GET() {
  return new Response(JSON.stringify(screenJson()), { headers: { "Content-Type": "application/json" } });
}
