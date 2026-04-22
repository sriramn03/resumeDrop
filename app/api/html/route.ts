import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: { tex?: string };
  try {
    body = await req.json();
  } catch {
    return new Response("Invalid JSON body", { status: 400 });
  }

  const tex = (body.tex || "").trim();
  if (!tex || !tex.includes("\\documentclass")) {
    return new Response("Provide a valid LaTeX document.", { status: 400 });
  }

  const dir = await mkdtemp(path.join(tmpdir(), "resumedrop-html-"));
  const input = path.join(dir, "doc.tex");
  try {
    await writeFile(input, tex, "utf8");
    const bodyHtml = await new Promise<string>((resolve, reject) => {
      const child = spawn("pandoc", [input, "-f", "latex", "-t", "html"], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      child.stdout.on("data", (d) => stdout.push(d));
      child.stderr.on("data", (d) => stderr.push(d));
      child.on("error", (err) => {
        const msg =
          (err as NodeJS.ErrnoException).code === "ENOENT"
            ? "pandoc not found. Install it with `brew install pandoc` and restart the dev server."
            : err.message;
        reject(new Error(msg));
      });
      child.on("close", (code) => {
        if (code === 0) resolve(Buffer.concat(stdout).toString("utf8"));
        else reject(new Error(`pandoc exited with code ${code}\n${Buffer.concat(stderr).toString("utf8")}`));
      });
    });

    const paired = pairMinipages(bodyHtml);
    const page = buildHtmlPage(paired);
    return new Response(page, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return new Response(`HTML export failed: ${message}`, { status: 500 });
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function pairMinipages(html: string): string {
  let out = html;
  // Pair consecutive <div class="minipage">...</div> blocks into a flex row wrapper.
  const pair = /(<div class="minipage">[\s\S]*?<\/div>)\s*(<div class="minipage">[\s\S]*?<\/div>)/;
  while (pair.test(out)) {
    out = out.replace(pair, '<div class="mp-row">$1$2</div>');
  }
  return out;
}

function buildHtmlPage(bodyHtml: string): string {
  const script = `
    function copyAll() {
      const page = document.querySelector('.page');
      if (!page) return;
      const range = document.createRange();
      range.selectNodeContents(page);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      try { document.execCommand('copy'); } catch (e) {}
      sel.removeAllRanges();
    }
    function copyAndOpenDocs() {
      copyAll();
      window.open('https://docs.new', '_blank');
    }
  `;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Resume — editable</title>
<style>
  :root { color-scheme: light; }
  html { background: #eee; }
  body {
    font-family: "Latin Modern Roman", "Cambria", "Georgia", "Times New Roman", serif;
    background: #eee;
    color: #111;
    margin: 0;
    padding: 24px;
  }
  .toolbar {
    position: sticky; top: 12px;
    background: #fff; border: 1px solid #ddd;
    padding: 10px 16px;
    max-width: 8.5in; margin: 0 auto 16px auto;
    border-radius: 8px;
    font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    font-size: 13px;
    display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
    z-index: 5;
    box-shadow: 0 1px 3px rgba(0,0,0,0.08);
  }
  .toolbar strong { font-size: 13px; }
  .toolbar .hint { color: #555; flex: 1 1 auto; }
  .toolbar button {
    font-family: inherit; font-size: 12px;
    padding: 6px 12px; border-radius: 6px; border: 1px solid #ccc;
    background: #f7f7f7; cursor: pointer;
  }
  .toolbar button.primary {
    background: #1a73e8; color: #fff; border-color: #1a73e8;
  }
  .toolbar button:hover { filter: brightness(0.96); }
  .page {
    background: #fff;
    max-width: 8.5in;
    margin: 0 auto;
    padding: 0.45in;
    min-height: 11in;
    box-shadow: 0 1px 4px rgba(0,0,0,0.1);
    line-height: 1.35;
    font-size: 11pt;
  }
  .page[contenteditable]:focus { outline: none; }
  .page .center { text-align: center; margin-bottom: 8px; }
  .page .center strong { font-size: 22pt; font-weight: bold; letter-spacing: 0.3px; }
  .page h1 {
    font-variant: small-caps;
    font-weight: normal;
    font-size: 12pt;
    margin: 10px 0 2px 0;
    border-bottom: 1px solid #333;
    padding-bottom: 2px;
  }
  .page .mp-row {
    display: flex; justify-content: space-between; gap: 12px;
    padding: 0 0.3cm;
  }
  .page .mp-row .minipage { display: block; flex: 0 1 auto; }
  .page .mp-row .minipage:last-child { text-align: right; }
  .page .mp-row p { margin: 0; padding: 0; }
  .page p { margin: 3px 0; padding: 0 0.3cm; }
  .page ul { padding-left: 1.2cm; margin: 2px 0 4px 0; }
  .page li { margin: 1px 0; }
  .page li p { margin: 0; padding: 0; }
  .page a { color: #1d4ed8; text-decoration: none; }
  .page a:hover { text-decoration: underline; }
  .math { font-style: normal; color: #888; }
</style>
</head>
<body>
  <div class="toolbar">
    <strong>Edit in browser</strong>
    <span class="hint">Click anywhere and type. Use ⌘B for bold. To move to Google Docs, click the button →</span>
    <button onclick="copyAll()">Copy all</button>
    <button class="primary" onclick="copyAndOpenDocs()">Copy + open Google Docs</button>
  </div>
  <div class="page" contenteditable="true" spellcheck="true">
    ${bodyHtml}
  </div>
  <script>${script}</script>
</body>
</html>`;
}
