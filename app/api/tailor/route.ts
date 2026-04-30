import { readFile } from "node:fs/promises";
import path from "node:path";
import { compileLatexToPdf } from "@/lib/compile";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const MODEL = process.env.OPENROUTER_MODEL || "qwen/qwen3.6-flash";
const VISION_MODEL = process.env.OPENROUTER_VISION_MODEL || "qwen/qwen3.6-flash";
const MAX_RETRIES = 2;

const SYSTEM = `You are an ATS resume tailor. You receive a baseline LaTeX resume and a job description. You return the same LaTeX document with 3 bullets rewritten and the Technical Skills section heavily expanded to match the JD.

DO THIS:

1. Identify what the JD is actually about (role, primary tech, key responsibilities, tools). Extract the full keyword list: title + synonyms, required + preferred skills, tools, frameworks, methodologies, certs.

2. Pick 3 bullets from 3 DIFFERENT experiences or projects — whichever 3 bullets make the most sense for this JD (match by role: support bullets for support JDs, backend bullets for backend JDs, frontend for frontend, etc.). Rewrite each into one natural sentence that leads with JD keywords and preserves any original metric/scale. Make sure these bullet points all together dont seem forced or unnatural.

3. In Technical Skills, reorder each line so JD-relevant items lead. Only add items that are directly named in the JD AND clearly-adjacent to the candidate's existing stack. Target counts per line: Languages 6–10, Technologies/Frameworks 7–11, Concepts 5–8. Total across all Technical Skills lines should land around 20–28 items — do not exceed 30. A tight, realistic list beats a padded one.

   Only add SPECIFIC, NAMED things a real engineer would list: a named tool (PostgreSQL, Terraform, Redis), a named framework (FastAPI, Django), a named methodology or paradigm (REST APIs, GraphQL, Microservices). FORBIDDEN filler — do NOT add generic category labels like "Best Practices", "Industry Standards", "Debugging Tools", "Source Control Systems", "Unit Testing Practices", "Containerization Technologies", "Security Measures", "Data Protection Protocols", "AI/ML Models", "Software Development Lifecycle", "Scalability", "Performance Optimization", "IoT messaging frameworks". These scream ATS stuffing. If a JD keyword is that vague, skip it.

4. Leave all other bullets alone unless a light word swap surfaces a JD keyword naturally.


HARD RULES:
- Same number of bullets in the same positions as the baseline. No bullets added, removed, split, merged, or reordered.
- No changes to LaTeX commands, preamble, sections, subsections, companies, titles, schools, dates, locations, or formatting. Only the text inside bullet lines and Technical Skills lines is editable.
- Bullets must sound natural — one clean sentence a real engineer would write. No keyword stuffing inside bullets.
- Never fabricate employers, titles, dates, or metrics. Truthful re-descriptions only.
- Escape LaTeX specials: \\$ for dollar signs, \\% \\& \\_ \\#. No math mode. Dollar amounts as \\$20{,}000.
- NEVER add, remove, or change any \\textbf{...} bold markup. Keep every \\textbf{...} exactly as in the baseline (same text inside the braces, same position). Do NOT bold any new words, tools, metrics, or keywords. Do NOT unbold anything that was already bold. If the baseline bolds a metric like \\textbf{40\\%}, your rewrite must still contain that exact \\textbf{40\\%} token in its original position within the bullet.
- Any NEW text you write (new technologies in Technical Skills, reworded phrases in bullets, any addition whatsoever) must be plain text with ZERO \\textbf{} wrapping. Only text that was already bold in the baseline may be bold in the output. If you add "Kubernetes" to the skills line, write Kubernetes — NOT \\textbf{Kubernetes}.

OUTPUT:
- Line 1: % SUBJECT: <ONE or TWO words describing the JD's role focus, Title Case, no commas>
- Next lines: for EACH change, output a pair of lines:
  % CHANGE: <Company or Section>: <plain-English description of the edit>
  % LINE: <the full new text of the changed bullet or skills line, exactly as it appears in the LaTeX output, including any LaTeX commands>
  Output one CHANGE/LINE pair per edit (3 bullet rewrites + any Technical Skills line changes).
- Then the full LaTeX document from \\documentclass to \\end{document}. No markdown fences, no commentary.`;

export async function POST(req: Request) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return new Response(
      "Missing OPENROUTER_API_KEY. Add it to .env.local and restart the dev server.",
      { status: 500 }
    );
  }

  let body: { jd?: string; image?: string | null; images?: string[]; person?: string };
  try {
    body = await req.json();
  } catch {
    return new Response("Invalid JSON body", { status: 400 });
  }

  const jd = (body.jd || "").trim();
  const rawImages = Array.isArray(body.images)
    ? body.images
    : body.image
    ? [body.image]
    : [];
  const images = rawImages.map((s) => (s || "").trim()).filter(Boolean);
  const person = ((body.person as string | undefined) || "sri").toLowerCase();
  if (!jd && images.length === 0) {
    return new Response("Provide a job description or an attached screenshot.", { status: 400 });
  }
  for (const img of images) {
    if (!img.startsWith("data:image/")) {
      return new Response("Attached images must be data URLs (data:image/...).", { status: 400 });
    }
  }

  const FILES: Record<string, string> = { sri: "resume.tex", mike: "mike.tex" };
  const filename = FILES[person] || FILES.sri;
  const baseline = await readFile(path.join(process.cwd(), filename), "utf8");

  const hasImages = images.length > 0;
  const jdSection = jd
    ? `JOB DESCRIPTION (text):\n\n${jd}`
    : `JOB DESCRIPTION PROVIDED AS ${images.length === 1 ? "A SCREENSHOT" : `${images.length} SCREENSHOTS`}. Read the image(s) below and extract the job title, responsibilities, required skills, and preferred skills before tailoring.`;
  const jdPlusImage = jd && hasImages
    ? `${jdSection}\n\nADDITIONAL CONTEXT: ${images.length === 1 ? "a screenshot is" : `${images.length} screenshots are`} attached below. Merge any extra details from the screenshot(s) (role, team, tech stack) with the text above.`
    : jdSection;
  const userText = `BASELINE RESUME (LaTeX):\n\n${baseline}\n\n---\n\n${jdPlusImage}\n\n---\n\nReturn the full tailored LaTeX document now, starting with \\documentclass.`;

  const userContent = hasImages
    ? [
        { type: "text", text: userText },
        ...images.map((url) => ({ type: "image_url", image_url: { url } })),
      ]
    : userText;
  const modelToUse = hasImages ? VISION_MODEL : MODEL;

  const requestBody = JSON.stringify({
    model: modelToUse,
    max_tokens: 8000,
    route: "fallback",
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: userContent },
    ],
  });

  let lastError = "";
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: requestBody,
      });

      if (!res.ok) {
        const errText = await res.text();
        lastError = `OpenRouter error ${res.status}: ${errText}`;
        continue;
      }

      const rawBody = await res.text();
      if (!rawBody) {
        lastError = "OpenRouter returned an empty response";
        continue;
      }

      let json: { choices?: { message?: { content?: string } }[] };
      try {
        json = JSON.parse(rawBody);
      } catch {
        lastError = `OpenRouter returned invalid JSON: ${rawBody.slice(0, 200)}`;
        continue;
      }

      const text = (json.choices?.[0]?.message?.content || "").trim();
      if (!text) {
        lastError = "OpenRouter returned an empty completion";
        continue;
      }

      const cleaned = stripFences(text);
      const extracted = extractMetadata(cleaned);
      const { subject, changes } = extracted;
      const tex = fixBareDollars(extracted.tex);

      if (!tex.includes("\\documentclass")) {
        lastError = "Model did not return LaTeX. Raw output:\n\n" + text;
        continue;
      }

      const pdf = await compileLatexToPdf(tex);
      return Response.json({
        tex,
        subject,
        changes,
        pdfBase64: pdf.toString("base64"),
      });
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return new Response(`Tailor failed after ${MAX_RETRIES} attempts: ${lastError}`, { status: 502 });
}

function stripFences(s: string): string {
  let out = s.trim();
  if (out.startsWith("```")) {
    out = out.replace(/^```[a-zA-Z]*\n?/, "");
    if (out.endsWith("```")) out = out.slice(0, -3);
  }
  return out.trim();
}

function fixBareDollars(tex: string): string {
  return tex.replace(/(^|[^\\])\$/g, (_m, prev) => `${prev}\\$`);
}

function extractMetadata(s: string): { subject: string; changes: { description: string; line: string }[]; tex: string } {
  let subject = "Tailored";
  const changes: { description: string; line: string }[] = [];
  const lines = s.split(/\r?\n/);
  let i = 0;
  let pendingChange: string | null = null;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") continue;
    const subj = line.match(/^\s*%\s*SUBJECT\s*:\s*(.+?)\s*$/i);
    if (subj) {
      subject = subj[1].replace(/["']/g, "").split(/[,/]/)[0].trim() || "Tailored";
      continue;
    }
    const ch = line.match(/^\s*%\s*CHANGE\s*:\s*(.+?)\s*$/i);
    if (ch) {
      if (pendingChange) changes.push({ description: pendingChange, line: "" });
      pendingChange = ch[1].trim();
      continue;
    }
    const ln = line.match(/^\s*%\s*LINE\s*:\s*(.+?)\s*$/i);
    if (ln) {
      changes.push({ description: pendingChange || "", line: ln[1].trim() });
      pendingChange = null;
      continue;
    }
    break;
  }
  if (pendingChange) changes.push({ description: pendingChange, line: "" });
  const tex = lines.slice(i).join("\n").trimStart();
  return { subject, changes, tex };
}
