import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { compileLatexToPdf } from "@/lib/compile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FILES: Record<string, string> = {
  sri: "resume.tex",
  mike: "mike.tex",
};

function resolveFile(person: string): string | null {
  const key = person.toLowerCase();
  const filename = FILES[key];
  if (!filename) return null;
  return path.join(process.cwd(), filename);
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const person = url.searchParams.get("person") || "sri";
  const file = resolveFile(person) ?? resolveFile("sri")!;
  const tex = await readFile(file, "utf8");
  return new Response(tex, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

export async function PUT(req: Request) {
  let body: { person?: string; tex?: string };
  try {
    body = await req.json();
  } catch {
    return new Response("Invalid JSON body", { status: 400 });
  }
  const person = (body.person || "").toLowerCase();
  const tex = typeof body.tex === "string" ? body.tex : "";
  const file = resolveFile(person);
  if (!file) return new Response("Unknown person", { status: 400 });
  if (!tex.includes("\\documentclass") || !tex.includes("\\end{document}")) {
    return new Response("Tex must contain \\documentclass and \\end{document}", { status: 400 });
  }

  try {
    const pdf = await compileLatexToPdf(tex);
    await writeFile(file, tex, "utf8");
    return Response.json({ ok: true, pdfBase64: pdf.toString("base64") });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return new Response(`Compile failed, baseline NOT saved:\n\n${msg.slice(0, 2000)}`, {
      status: 422,
    });
  }
}
