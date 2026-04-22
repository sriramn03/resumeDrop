import { readFile } from "node:fs/promises";
import path from "node:path";
import { compileLatexToPdf } from "@/lib/compile";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const FILES: Record<string, string> = {
  sri: "resume.tex",
  mike: "mike.tex",
};

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const person = (url.searchParams.get("person") || "sri").toLowerCase();
    const filename = FILES[person] || FILES.sri;
    const tex = await readFile(path.join(process.cwd(), filename), "utf8");
    const pdf = await compileLatexToPdf(tex);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return new Response(msg, { status: 500 });
  }
}
