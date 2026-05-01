import { readFile } from "node:fs/promises";
import path from "node:path";
import { compileLatexToPdf } from "@/lib/compile";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const MODEL = process.env.OPENROUTER_MODEL || "x-ai/grok-4.1-fast";
const VISION_MODEL = process.env.OPENROUTER_VISION_MODEL || "x-ai/grok-4.1-fast";
const SCOPE_MODEL = process.env.OPENROUTER_SCOPE_MODEL || "x-ai/grok-4.1-fast";
const MAX_ATTEMPTS = 3;

type Change = { description: string; line: string };

const SYSTEM = `You are an ATS resume tailor. You receive a baseline LaTeX resume and a job description and return the same LaTeX document with exactly 3 bullets rewritten and the Technical Skills section reordered/expanded for the JD.

PROCESS

1. Extract from the JD: role title and synonyms, primary tech, key responsibilities, required skills, preferred skills, tools, frameworks, methodologies. Build one keyword list.

2. Pick 3 bullets to rewrite, each from a DIFFERENT experience or project. Score each candidate by (recency weight) x (keyword overlap with the JD). Prefer bullets whose original topic is closest to the JD: support bullets for support JDs, backend for backend, frontend for frontend, ML for ML. Break ties toward more recent roles. Do not always pick the same 3.

3. Rewrite each chosen bullet:
   - One sentence in the SAME past-tense voice the rest of the resume uses. No present-tense or gerund-led ("Building...", "Leading...") rewrites unless the baseline bullet already used that voice.
   - Lead with a concrete action verb followed by the most JD-relevant keyword. You MAY change the leading verb.
   - Length budget: stay within +/-10% of the original character count. Never grow a bullet by more than one short clause.
   - Every metric, number, money amount, and proper noun present in the original bullet MUST appear in the rewrite (40\\%, \\$20{,}000, 60k MAU, 200+, 2 weeks, etc.). Their \\textbf{...} wrappers stay exactly as-is.
   - Stay truthful. Re-describe; do not invent.

4. Technical Skills:
   - Reorder each line so JD-relevant items lead. Add only SPECIFIC, NAMED tools / frameworks / paradigms that are directly mentioned in the JD AND adjacent to the candidate's existing stack (PostgreSQL, Terraform, Redis, FastAPI, Django, GraphQL, REST APIs, Microservices, gRPC, Kafka, etc.).
   - FORBIDDEN filler — never add generic category labels: "Best Practices", "Industry Standards", "Debugging Tools", "Source Control Systems", "Unit Testing", "Containerization Technologies", "Security Measures", "Data Protection Protocols", "AI/ML Models", "Software Development Lifecycle", "Scalability", "Performance Optimization", "IoT messaging frameworks". If a JD keyword is that vague, skip it.
   - TOTAL items across all Technical Skills lines: aim for 22-28. Hard cap 30. A tight, realistic list beats a padded one.

5. Leave every other bullet alone unless a single light word swap surfaces a JD keyword naturally without changing length.

HARD RULES

- Output the WHOLE document. Same number of bullets, same positions, same companies, titles, schools, dates, locations.
- Preamble (everything from \\documentclass through \\begin{document}) must be byte-identical to the baseline. Do not touch margins, fontsize, geometry, titlespacing, itemsep/parsep/topsep, sections, or package imports. Auto-fit happens downstream.
- \\textbf{...} markup is locked. Every \\textbf{X} present in the baseline must appear with the SAME X in the output, in the same bullet or skills line. Do NOT add new \\textbf{} and do NOT remove any existing \\textbf{}.
    Baseline: ...response time by \\textbf{40\\%}.
    OK:        ...customer support response time by \\textbf{40\\%}.
    BAD:       ...customer support response time by \\textbf{40 percent}.
    BAD:       ...customer support response time by 40\\%.
    BAD:       ...customer support response time by \\textbf{40\\%} \\textbf{overall}.
- New text added to Technical Skills must be plain text. Write Kubernetes, never \\textbf{Kubernetes}.
- Escape LaTeX specials in any new prose: \\$ \\% \\& \\_ \\#. No math mode. Money: \\$20{,}000.
- Never fabricate employers, titles, dates, or metrics.

VISION INPUT

If the JD is provided as image(s), first OCR the screenshot(s) and extract title, responsibilities, required and preferred skills, then proceed. Use only what is actually in the image.

OUTPUT FORMAT

Output the metadata block first. Each metadata line begins with %. The first non-metadata line MUST be \\documentclass.

% SUBJECT: <one or two words, Title Case, no commas>
% CHANGE: <Company name or "Skills">: <plain-English description of the edit>
% LINE: <the full new LaTeX text of that bullet or skills line>
% CHANGE: ...
% LINE: ...
... one CHANGE/LINE pair for each edit (3 bullet rewrites + however many skills lines you touched)

Then the FULL LaTeX document starting at \\documentclass and ending with \\end{document}. No markdown fences. No commentary outside the metadata.`;

const SCOPE_SYSTEM = `You are the FINAL-GATE scope filter for a resume-tailoring tool. Earlier stages of the workflow already validate input quality. Your only job is to catch jobs that are WILDLY off-base for the candidate's resume — the kind of mismatch that would obviously embarrass the candidate or waste a recruiter's time. You are NOT a fit-judger and NOT a quality-judger. You are a sanity gate.

DEFAULT TO IN_SCOPE.

The candidate's resume is provided. Read it carefully — degree, titles, tech stack, level. Then read the JD. Most JDs are in-scope, including JDs that don't perfectly match the resume. Borderline cases default to IN_SCOPE. If you are less than 90% sure the JD is wildly off-base, return IN_SCOPE.

A JD is OUT_OF_SCOPE only if the role belongs to a fundamentally different category of work than the resume describes. For a software engineering / CS / technical resume, OUT_OF_SCOPE looks like:

- Food service: McDonald's crew, fast-food cashier, barista, line cook, prep cook, dishwasher, server, busser, host
- Retail / front-line: cashier, sales associate, stocker, store clerk, fitting room attendant
- Warehouse / logistics labor: warehouse picker/packer, forklift operator, loader, mover, courier, delivery driver, rideshare driver, trucker
- Construction / trades / manual labor: laborer, landscaper, painter, roofer, electrician (licensed), plumber, HVAC tech, welder, machinist, mechanic
- Clinical healthcare: RN, LPN, MD, PA, NP, dental hygienist, EMT, paramedic, CNA, medical assistant, phlebotomist, surgical tech, physical therapist
- Licensed professions where the resume shows no matching license: lawyer, paralegal-with-bar, CPA, real estate agent, financial advisor with Series licenses, insurance agent, pilot, captain
- Wet labs / hands-on labs the candidate has no training in: bench biologist, organic chemist, lab tech doing pipetting, animal handler
- K-12 teaching, daycare, childcare, social work, case management
- Pure office/admin clerical: receptionist, executive assistant, data entry clerk, file clerk, mail room
- Hospitality front-of-house: hotel front desk, concierge, housekeeper, bellhop, valet
- Security / public safety: security guard, police officer, firefighter, military recruit
- Personal services: hair stylist, esthetician, nail tech, massage therapist, personal trainer

EXPLICITLY IN-SCOPE for any software/CS resume — DO NOT REJECT THESE:

- Any software engineering role, any seniority (intern, new grad, junior, mid, senior, staff, principal, distinguished, manager, director, lead, architect)
- Any stack the candidate has not used (the tool will tailor for it — Rust, Elixir, Scala, Kotlin, Swift, anything)
- Any specialization: backend, frontend, full-stack, mobile, iOS, Android, embedded, firmware, systems, kernel, compilers, graphics, gamedev, blockchain, crypto, web3
- Adjacent technical roles: SRE, DevOps, platform, infra, cloud, security, AppSec, red team, blue team, QA engineer, test engineer, support engineer, solutions engineer, sales engineer, forward deployed engineer, technical PM, developer relations, devrel, DX, prompt engineer, applied scientist, ML engineer, MLOps, data engineer, data scientist, data analyst, analytics engineer, BI engineer, BI developer
- Research positions in CS or related quantitative fields, including PhD-level postings if the candidate has any research bullet
- Roles at non-tech companies that hire engineers (banks, hospitals, retail HQ, government, defense, consulting firms, startups in any vertical)
- Vague or sparse JDs — give the benefit of the doubt
- Roles slightly more senior or junior than the candidate's apparent level
- "Founder", "founding engineer", "technical co-founder" type roles
- Internships and co-op postings
- Contract, freelance, or part-time engineering roles
- Roles that primarily ask for skills the candidate has, even if listed under a different job title
- JDs in any language (translate mentally, classify by content)
- Hybrid technical/non-technical roles where the technical half is real (e.g. "data analyst with 30% stakeholder communication")
- Roles where the candidate is underqualified but the role IS technical (e.g. Staff Engineer for a new grad — out-of-fit, not out-of-scope; let the user decide)

KEY DISTINCTION: "out-of-fit" is NOT "out-of-scope". A senior role for a junior candidate is in-scope. A different stack is in-scope. A different sub-discipline of CS is in-scope. Only return out-of-scope when the JOB CATEGORY itself is fundamentally non-engineering relative to the resume.

If the resume itself is not technical (e.g. you read it and it's a nursing resume), then mirror the same logic from that resume's category — only reject WILDLY mismatched JDs for that profile.

OUTPUT

Return STRICTLY one line of compact JSON, no markdown fences, no commentary, no explanation outside the JSON. Schemas:

If in-scope: {"in_scope": true}
If out-of-scope: {"in_scope": false, "reason": "<one short sentence: name the specific role from the JD and explain why it is wildly off-base for THIS resume, e.g. 'McDonald\\u2019s crew member is fast-food labor, not a fit for a software engineering resume'>"}

Keep the reason under 200 characters. Be direct and specific. Cite the role by name as written in the JD.`;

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
  const baselineBolds = extractTextbfTokens(baseline);

  const hasImages = images.length > 0;
  const jdSection = jd
    ? `JOB DESCRIPTION (text):\n\n${jd}`
    : `JOB DESCRIPTION PROVIDED AS ${images.length === 1 ? "A SCREENSHOT" : `${images.length} SCREENSHOTS`}. OCR the image(s) below and extract title, responsibilities, required and preferred skills before tailoring.`;
  const jdPlusImage = jd && hasImages
    ? `${jdSection}\n\nADDITIONAL CONTEXT: ${images.length === 1 ? "a screenshot is" : `${images.length} screenshots are`} attached below. Merge any extra details from the screenshot(s) (role, team, tech stack) with the text above.`
    : jdSection;
  const userText = `BASELINE RESUME (LaTeX):\n\n${baseline}\n\n---\n\n${jdPlusImage}\n\n---\n\nReturn the metadata block followed by the full tailored LaTeX document.`;

  const userContent = hasImages
    ? [
        { type: "text", text: userText },
        ...images.map((url) => ({ type: "image_url", image_url: { url } })),
      ]
    : userText;
  const modelToUse = hasImages ? VISION_MODEL : MODEL;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const enc = new TextEncoder();
      const send = (obj: unknown) => {
        try {
          controller.enqueue(enc.encode(JSON.stringify(obj) + "\n"));
        } catch {}
      };

      try {
        send({ type: "phase", label: "Checking job scope", progress: 0.02 });
        const scope = await checkScope(apiKey, baseline, jd, images);
        if (!scope.in_scope) {
          send({ type: "rejected", reason: scope.reason || "Job is out of scope for this resume." });
          controller.close();
          return;
        }

        let lastError = "";
        for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
          send({
            type: "phase",
            label: attempt === 0 ? "Tailoring resume" : `Retrying tailor (${attempt + 1}/${MAX_ATTEMPTS})`,
            progress: 0.15,
          });
          let text: string;
          try {
            text = await callOpenRouter(apiKey, modelToUse, SYSTEM, userContent);
          } catch (err) {
            lastError = err instanceof Error ? err.message : String(err);
            continue;
          }
          if (!text) {
            lastError = "OpenRouter returned an empty completion";
            continue;
          }

          send({ type: "phase", label: "Validating output", progress: 0.55 });
          const cleaned = stripFences(text);
          const { subject, changes, tex: rawTex } = extractMetadata(cleaned);
          if (!rawTex.includes("\\documentclass")) {
            lastError = "Model did not return LaTeX. Raw output:\n\n" + text.slice(0, 1200);
            continue;
          }
          const merged = forceBaselinePreamble(baseline, rawTex);
          const tex = fixBareDollars(merged);
          const parity = textbfParity(baselineBolds, extractTextbfTokens(tex));
          if (!parity.ok) {
            lastError = `\\textbf parity violated. Missing: [${parity.missing.join(" | ")}] Added: [${parity.added.join(" | ")}]`;
            continue;
          }

          send({ type: "phase", label: "Compiling LaTeX", progress: 0.65 });
          try {
            const pdf = await compileLatexToPdf(tex, (level, total) => {
              const p = 0.65 + (level / total) * 0.34;
              send({
                type: "phase",
                label: `Compiling fit pass ${level}/${total}`,
                progress: p,
              });
            });
            send({
              type: "result",
              tex,
              subject,
              changes,
              pdfBase64: pdf.toString("base64"),
            });
            controller.close();
            return;
          } catch (err) {
            lastError = err instanceof Error ? err.message : String(err);
            continue;
          }
        }

        send({
          type: "error",
          message: `Tailor failed after ${MAX_ATTEMPTS} attempts: ${lastError}`,
        });
        controller.close();
      } catch (err) {
        send({
          type: "error",
          message: err instanceof Error ? err.message : String(err),
        });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

async function checkScope(
  apiKey: string,
  baseline: string,
  jd: string,
  images: string[]
): Promise<{ in_scope: boolean; reason?: string }> {
  const userText = jd
    ? `RESUME (LaTeX):\n\n${baseline}\n\n---\n\nJOB DESCRIPTION:\n\n${jd}\n\n---\n\nReturn the JSON now.`
    : `RESUME (LaTeX):\n\n${baseline}\n\n---\n\nThe JD is provided as ${images.length === 1 ? "an attached screenshot" : `${images.length} attached screenshots`}. OCR and classify.\n\n---\n\nReturn the JSON now.`;

  const content = images.length
    ? [
        { type: "text", text: userText },
        ...images.map((url) => ({ type: "image_url", image_url: { url } })),
      ]
    : userText;

  let raw: string;
  try {
    raw = await callOpenRouter(apiKey, SCOPE_MODEL, SCOPE_SYSTEM, content, 200);
  } catch {
    return { in_scope: true };
  }
  const parsed = parseScopeJson(raw);
  if (!parsed) return { in_scope: true };
  return parsed;
}

function parseScopeJson(s: string): { in_scope: boolean; reason?: string } | null {
  const cleaned = stripFences(s).trim();
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const obj = JSON.parse(m[0]);
    if (typeof obj.in_scope !== "boolean") return null;
    return { in_scope: obj.in_scope, reason: typeof obj.reason === "string" ? obj.reason : undefined };
  } catch {
    return null;
  }
}

async function callOpenRouter(
  apiKey: string,
  model: string,
  system: string,
  user: unknown,
  maxTokens = 8000
): Promise<string> {
  const requestBody = JSON.stringify({
    model,
    max_tokens: maxTokens,
    route: "fallback",
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: requestBody,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenRouter error ${res.status}: ${errText.slice(0, 600)}`);
  }
  const rawBody = await res.text();
  if (!rawBody) throw new Error("OpenRouter returned an empty response");
  let json: { choices?: { message?: { content?: string } }[] };
  try {
    json = JSON.parse(rawBody);
  } catch {
    throw new Error(`OpenRouter returned invalid JSON: ${rawBody.slice(0, 200)}`);
  }
  return (json.choices?.[0]?.message?.content || "").trim();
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

function extractMetadata(s: string): { subject: string; changes: Change[]; tex: string } {
  const lines = s.split(/\r?\n/);
  const docIdx = lines.findIndex((l) => l.includes("\\documentclass"));
  if (docIdx < 0) {
    return { subject: "Tailored", changes: [], tex: s };
  }
  let endIdx = lines.length;
  for (let i = lines.length - 1; i >= docIdx; i--) {
    if (lines[i].includes("\\end{document}")) {
      endIdx = i + 1;
      break;
    }
  }
  const meta = lines.slice(0, docIdx);
  const tex = lines.slice(docIdx, endIdx).join("\n") + "\n";

  let subject = "Tailored";
  const changes: Change[] = [];
  let pendingDesc: string | null = null;
  for (const raw of meta) {
    const line = raw.trim();
    if (!line) continue;
    const subj = line.match(/^%?\s*SUBJECT\s*:\s*(.+)$/i);
    if (subj) {
      subject = subj[1].replace(/["']/g, "").split(/[,/]/)[0].trim() || "Tailored";
      continue;
    }
    const ch = line.match(/^%?\s*CHANGE\s*:\s*(.+)$/i);
    if (ch) {
      if (pendingDesc) changes.push({ description: pendingDesc, line: "" });
      pendingDesc = ch[1].trim();
      continue;
    }
    const ln = line.match(/^%?\s*LINE\s*:\s*(.+)$/i);
    if (ln) {
      changes.push({ description: pendingDesc || "", line: ln[1].trim() });
      pendingDesc = null;
    }
  }
  if (pendingDesc) changes.push({ description: pendingDesc, line: "" });
  return { subject, changes, tex };
}

function forceBaselinePreamble(baseline: string, modelTex: string): string {
  const begin = "\\begin{document}";
  const bIdx = baseline.indexOf(begin);
  const mIdx = modelTex.indexOf(begin);
  if (bIdx < 0 || mIdx < 0) return modelTex;
  const preamble = baseline.slice(0, bIdx);
  const body = modelTex.slice(mIdx + begin.length);
  const endTag = "\\end{document}";
  const endIdx = body.lastIndexOf(endTag);
  const trimmedBody = endIdx >= 0 ? body.slice(0, endIdx) : body;
  return `${preamble}${begin}${trimmedBody}${endTag}\n`;
}

function extractTextbfTokens(tex: string): string[] {
  const re = /\\textbf\{([^{}]*)\}/g;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(tex))) out.push(m[1]);
  return out;
}

function textbfParity(
  baseline: string[],
  output: string[]
): { ok: boolean; missing: string[]; added: string[] } {
  const missing: string[] = [];
  const outCopy = [...output];
  for (const t of baseline) {
    const idx = outCopy.indexOf(t);
    if (idx < 0) missing.push(t);
    else outCopy.splice(idx, 1);
  }
  const added = outCopy;
  return { ok: missing.length === 0 && added.length === 0, missing, added };
}
