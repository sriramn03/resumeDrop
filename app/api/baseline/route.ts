import { readFile } from "node:fs/promises";
import path from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FILES: Record<string, string> = {
  sri: "resume.tex",
  mike: "mike.tex",
};

export async function GET(req: Request) {
  const url = new URL(req.url);
  const person = (url.searchParams.get("person") || "sri").toLowerCase();
  const filename = FILES[person] || FILES.sri;
  const file = path.join(process.cwd(), filename);
  const tex = await readFile(file, "utf8");
  return new Response(tex, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
