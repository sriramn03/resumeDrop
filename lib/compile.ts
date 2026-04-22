import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";

const UNSAFE_PACKAGES = ["fontawesome5"];

function sanitizeTex(tex: string): string {
  let out = tex;
  for (const pkg of UNSAFE_PACKAGES) {
    const re = new RegExp(String.raw`\\usepackage(\[[^\]]*\])?\{${pkg}\}\s*\n?`, "g");
    out = out.replace(re, "");
  }
  return out;
}

type FitKnobs = {
  pt: 11 | 10.5 | 10 | 9.5 | 9;
  margin: number;
  itemsep: number;
  parsep: number;
  topsep: number;
  sectionTop: number;
  sectionBottom: number;
};

function levels(): FitKnobs[] {
  return [
    { pt: 11, margin: 0.5, itemsep: 5, parsep: 1, topsep: 6, sectionTop: 13, sectionBottom: 8 },
    { pt: 11, margin: 0.45, itemsep: 4, parsep: 1, topsep: 5, sectionTop: 11, sectionBottom: 7 },
    { pt: 11, margin: 0.45, itemsep: 3, parsep: 0, topsep: 4, sectionTop: 9, sectionBottom: 6 },
    { pt: 11, margin: 0.45, itemsep: 2, parsep: 0, topsep: 3, sectionTop: 7, sectionBottom: 5 },
    { pt: 11, margin: 0.45, itemsep: 1, parsep: 0, topsep: 2, sectionTop: 6, sectionBottom: 4 },
    { pt: 11, margin: 0.4, itemsep: 1, parsep: 0, topsep: 2, sectionTop: 5, sectionBottom: 3 },
    { pt: 10.5, margin: 0.4, itemsep: 1, parsep: 0, topsep: 1, sectionTop: 4, sectionBottom: 2 },
    { pt: 10, margin: 0.35, itemsep: 1, parsep: 0, topsep: 1, sectionTop: 3, sectionBottom: 2 },
    { pt: 10, margin: 0.3, itemsep: 0, parsep: 0, topsep: 1, sectionTop: 3, sectionBottom: 1 },
    { pt: 9.5, margin: 0.3, itemsep: 0, parsep: 0, topsep: 0, sectionTop: 2, sectionBottom: 1 },
    { pt: 9, margin: 0.3, itemsep: 0, parsep: 0, topsep: 0, sectionTop: 2, sectionBottom: 0 },
  ];
}

function applyKnobs(tex: string, k: FitKnobs): string {
  let out = tex;

  if (k.pt === 11) {
    out = out.replace(/\\documentclass\[([^\]]*)\]\{article\}/, `\\documentclass[letterpaper,11pt]{article}`);
  } else {
    out = out.replace(/\\documentclass\[([^\]]*)\]\{article\}/, `\\documentclass[letterpaper,10pt]{article}`);
  }

  out = out.replace(
    /\\geometry\{[^}]*\}/,
    `\\geometry{left=${k.margin}in, right=${k.margin}in, top=${k.margin - 0.2}in, bottom=${k.margin - 0.2}in}`
  );

  out = out.replace(
    /\\titlespacing\*\{\\section\}\{0pt\}\{[^}]*\}\{[^}]*\}/,
    `\\titlespacing*{\\section}{0pt}{${k.sectionTop}pt}{${k.sectionBottom}pt}`
  );

  out = out.replace(
    /itemsep=\d+(?:\.\d+)?pt,\s*parsep=\d+(?:\.\d+)?pt,\s*topsep=\d+(?:\.\d+)?pt/g,
    `itemsep=${k.itemsep}pt, parsep=${k.parsep}pt, topsep=${k.topsep}pt`
  );

  const scaleMatch = (() => {
    switch (k.pt) {
      case 10.5:
        return "\\AtBeginDocument{\\fontsize{10.5}{12.6}\\selectfont}";
      case 9.5:
        return "\\AtBeginDocument{\\fontsize{9.5}{11.4}\\selectfont}";
      default:
        return "";
    }
  })();
  if (scaleMatch) {
    out = out.replace(/\\begin\{document\}/, `${scaleMatch}\n\\begin{document}`);
  }

  out = distributeFillToFillPage(out);

  return out;
}

function distributeFillToFillPage(tex: string): string {
  let count = 0;
  let out = tex.replace(/\\section\{/g, (match) => {
    count++;
    return count === 1 ? match : `\\vspace*{\\fill}\n${match}`;
  });
  out = out.replace(/\\end\{document\}/, `\\vspace*{\\fill}\n\\end{document}`);
  return out;
}

const REMOTE_LATEX_URL = process.env.REMOTE_LATEX_URL || "https://latex.ytotech.com/builds/sync";
const USE_REMOTE = !!process.env.VERCEL || process.env.LATEX_REMOTE === "1";

async function runRemote(tex: string): Promise<Buffer> {
  const res = await fetch(REMOTE_LATEX_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      compiler: "pdflatex",
      resources: [{ main: true, content: sanitizeTex(tex) }],
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Remote LaTeX compile failed (${res.status}): ${errText.slice(0, 800)}`);
  }
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("application/pdf")) {
    const text = await res.text().catch(() => "");
    throw new Error(`Remote LaTeX returned non-PDF (${ct}): ${text.slice(0, 800)}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function runLocalTectonic(tex: string): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), "resumedrop-"));
  const input = path.join(dir, "doc.tex");
  const output = path.join(dir, "doc.pdf");
  try {
    await writeFile(input, sanitizeTex(tex), "utf8");
    const log = await new Promise<string>((resolve, reject) => {
      const child = spawn("tectonic", ["--chatter", "minimal", "-o", dir, input], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      const chunks: Buffer[] = [];
      child.stdout.on("data", (d) => chunks.push(d));
      child.stderr.on("data", (d) => chunks.push(d));
      child.on("error", reject);
      child.on("close", (code) => {
        const out = Buffer.concat(chunks).toString("utf8");
        if (code === 0) resolve(out);
        else reject(new Error(`tectonic exited with code ${code}\n${out}`));
      });
    });
    return await readFile(output).catch(() => {
      throw new Error(`tectonic produced no PDF. Log:\n${log}`);
    });
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function runTectonic(tex: string): Promise<Buffer> {
  if (USE_REMOTE) return runRemote(tex);
  try {
    return await runLocalTectonic(tex);
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return runRemote(tex);
    throw e;
  }
}

async function pageCount(pdf: Buffer): Promise<number> {
  const doc = await PDFDocument.load(new Uint8Array(pdf), { updateMetadata: false });
  return doc.getPageCount();
}

export async function compileLatexToPdf(tex: string): Promise<Buffer> {
  const knobsList = levels();
  let lastErr: unknown = null;
  let lastPdf: Buffer | null = null;

  for (const knobs of knobsList) {
    try {
      const adjusted = applyKnobs(tex, knobs);
      const pdf = await runTectonic(adjusted);
      const pages = await pageCount(pdf);
      if (pages === 1) return pdf;
      lastPdf = pdf;
    } catch (e) {
      lastErr = e;
    }
  }

  if (lastPdf) return lastPdf;
  throw lastErr instanceof Error ? lastErr : new Error("Failed to compile resume PDF");
}
