"use client";

import { ChangeEvent, ClipboardEvent, useEffect, useMemo, useRef, useState } from "react";

type Change = { description: string; line: string };
type Version = { subject: string; tex: string; pdfUrl: string; changes: Change[] };
type Person = "sri" | "mike";

const PEOPLE: Record<Person, { label: string; fileBase: string }> = {
  sri: { label: "Sri", fileBase: "Sriram Narlapati Resume" },
  mike: { label: "Mike", fileBase: "Michael Hakizumwami Resume" },
};

export default function Home() {
  const [person, setPerson] = useState<Person>("sri");
  const [jd, setJd] = useState("");
  const [baselineTex, setBaselineTex] = useState<string | null>(null);
  const [baselinePdfUrl, setBaselinePdfUrl] = useState<string | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [mode, setMode] = useState<"baseline" | "tailored">("baseline");
  const [loading, setLoading] = useState(false);
  const [baselineLoading, setBaselineLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const [copied, setCopied] = useState(false);
  const [images, setImages] = useState<{ dataUrl: string; name: string }[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    const createdUrls: string[] = [];
    setBaselineLoading(true);
    setBaselineTex(null);
    setBaselinePdfUrl(null);
    setVersions([]);
    setMode("baseline");
    (async () => {
      try {
        const [pdfRes, texRes] = await Promise.all([
          fetch(`/api/baseline-pdf?person=${person}`),
          fetch(`/api/baseline?person=${person}`),
        ]);
        if (!pdfRes.ok) throw new Error(await pdfRes.text());
        if (!texRes.ok) throw new Error(await texRes.text());
        const blob = await pdfRes.blob();
        const tex = await texRes.text();
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        createdUrls.push(url);
        setBaselinePdfUrl(url);
        setBaselineTex(tex);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load baseline");
      } finally {
        if (!cancelled) setBaselineLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [person]);

  useEffect(() => {
    return () => {
      versions.forEach((v) => URL.revokeObjectURL(v.pdfUrl));
    };
  }, [versions]);

  const latest = versions[versions.length - 1] ?? null;

  const displayedPdfUrl = mode === "tailored" && latest ? latest.pdfUrl : baselinePdfUrl;
  const displayedTex = mode === "tailored" && latest ? latest.tex : baselineTex;

  const title = useMemo(() => {
    if (mode === "tailored" && latest) return `${latest.subject} Resume V${versions.length}`;
    return "Baseline resume";
  }, [mode, latest, versions.length]);

  const readImageFile = (file: File) => {
    if (!file.type.startsWith("image/")) {
      setError("Attachment must be an image.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setImages((prev) => [
        ...prev,
        { dataUrl: String(reader.result), name: file.name || "screenshot.png" },
      ]);
    };
    reader.onerror = () => setError("Failed to read image.");
    reader.readAsDataURL(file);
  };

  const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    files.forEach(readImageFile);
    e.target.value = "";
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    let handled = false;
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          readImageFile(file);
          handled = true;
        }
      }
    }
    if (handled) e.preventDefault();
  };

  const removeImage = (index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
  };

  const compile = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/tailor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jd, images: images.map((i) => i.dataUrl), person }),
      });
      if (!res.ok) {
        throw new Error((await res.text()) || `Request failed: ${res.status}`);
      }
      const data = (await res.json()) as { tex: string; subject?: string; changes?: Change[]; pdfBase64: string };
      const bytes = Uint8Array.from(atob(data.pdfBase64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const rawChanges = Array.isArray(data.changes) ? data.changes : [];
      const normalized: Change[] = rawChanges.map((c) =>
        typeof c === "string" ? { description: c, line: "" } : c
      );
      setVersions((prev) => [
        ...prev,
        {
          subject: data.subject || "Tailored",
          tex: data.tex,
          pdfUrl: url,
          changes: normalized,
        },
      ]);
      setMode("tailored");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  const revert = () => {
    setMode("baseline");
  };

  const download = () => {
    if (!displayedPdfUrl) return;
    const a = document.createElement("a");
    a.href = displayedPdfUrl;
    a.download = `${PEOPLE[person].fileBase}.pdf`;
    a.click();
  };

  const downloadTex = () => {
    if (!latest) return;
    const blob = new Blob([latest.tex], { type: "application/x-tex" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${PEOPLE[person].fileBase}.tex`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyTex = async () => {
    if (!displayedTex) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(displayedTex);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to copy LaTeX");
    }
  };

  return (
    <main className="min-h-screen flex flex-col">
      <header className="flex items-center justify-between px-6 py-3 border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-md bg-gradient-to-br from-indigo-500 to-fuchsia-500" />
          <h1 className="text-lg font-semibold tracking-tight">ResumeDrop</h1>
          <span className="text-xs text-white/50">subtle ATS tailoring</span>
          <span
            className={`ml-2 text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full border ${
              mode === "tailored"
                ? "bg-emerald-500/10 text-emerald-300 border-emerald-400/30"
                : "bg-white/5 text-white/60 border-white/10"
            }`}
          >
            {mode === "tailored" ? `V${versions.length}` : "Baseline"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-md border border-white/10 overflow-hidden">
            {(Object.keys(PEOPLE) as Person[]).map((p) => (
              <button
                key={p}
                onClick={() => setPerson(p)}
                disabled={loading || baselineLoading || p === person}
                className={`px-3 py-1.5 text-xs font-medium transition ${
                  p === person
                    ? "bg-white/15 text-white"
                    : "bg-transparent text-white/60 hover:bg-white/5"
                } disabled:cursor-not-allowed`}
              >
                {PEOPLE[p].label}
              </button>
            ))}
          </div>
          <button
            onClick={compile}
            disabled={loading || (!jd.trim() && images.length === 0)}
            className="px-4 py-2 rounded-md bg-emerald-500 text-black text-sm font-semibold hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {loading ? "Compiling..." : "Compile"}
          </button>
        </div>
      </header>

      <section className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-0 min-h-0">
        <div className="p-5 border-r border-white/10 flex flex-col gap-3 min-h-0">
          <div className="flex items-center justify-between gap-2">
            <label className="text-sm text-white/70">Job description</label>
            <button
              onClick={() => fileInputRef.current?.click()}
              className="text-xs px-2 py-1 rounded bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-200"
            >
              {images.length > 0 ? `Add screenshot (${images.length})` : "Attach screenshots"}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={onFileChange}
              className="hidden"
            />
          </div>

          <textarea
            value={jd}
            onChange={(e) => setJd(e.target.value)}
            onPaste={onPaste}
            placeholder="Paste the job description here... (you can also paste a screenshot)"
            className="flex-1 min-h-[240px] resize-none rounded-lg bg-black/40 border border-white/10 p-3 text-sm outline-none focus:border-white/30"
          />

          {images.length > 0 && (
            <div className="flex flex-col gap-2">
              {images.map((img, i) => (
                <div
                  key={i}
                  className="flex items-center gap-3 rounded-md border border-white/10 bg-black/40 p-2"
                >
                  <img
                    src={img.dataUrl}
                    alt={img.name}
                    className="h-14 w-14 rounded border border-white/10 object-cover"
                  />
                  <span className="text-xs text-white/60 truncate flex-1">{img.name}</span>
                  <button
                    onClick={() => removeImage(i)}
                    className="text-xs px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className="text-sm text-red-300 bg-red-500/10 border border-red-500/30 rounded-md p-2 whitespace-pre-wrap max-h-40 overflow-auto">
              {error}
            </div>
          )}
        </div>

        <div className="flex flex-col min-h-0">
          <div className="flex items-center justify-between px-5 py-3 border-b border-white/10 gap-2 flex-wrap">
            <label className="text-sm text-white/70 truncate">{title}</label>
            <div className="flex items-center gap-2">
              <button
                onClick={download}
                disabled={!displayedPdfUrl}
                className="text-xs px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 disabled:opacity-40"
              >
                Download PDF
              </button>
              <button
                onClick={copyTex}
                disabled={!displayedTex}
                title="Copy the full LaTeX source to your clipboard. Paste into Overleaf to edit."
                className="text-xs px-2 py-1 rounded bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-200 disabled:opacity-40"
              >
                {copied ? "Copied!" : "Copy .tex"}
              </button>
              {latest && mode === "tailored" && (
                <button
                  onClick={() => setShowDiff(true)}
                  className="text-xs px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10"
                >
                  View changes
                </button>
              )}
              {latest && (
                <button
                  onClick={downloadTex}
                  className="text-xs px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10"
                >
                  Download .tex
                </button>
              )}
              {versions.length > 0 && mode === "tailored" && (
                <button
                  onClick={revert}
                  className="text-xs px-2 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200"
                >
                  Revert to base
                </button>
              )}
              {mode === "baseline" && versions.length > 0 && (
                <button
                  onClick={() => setMode("tailored")}
                  className="text-xs px-2 py-1 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-200"
                >
                  Show V{versions.length}
                </button>
              )}
            </div>
          </div>
          <div className="flex-1 bg-neutral-900 relative min-h-[60vh]">
            {(baselineLoading || loading) && (
              <div className="absolute inset-0 z-10 bg-neutral-900 flex items-center justify-center text-white/60 text-sm">
                {loading ? "Tailoring with Qwen..." : "Compiling baseline..."}
              </div>
            )}
            {displayedPdfUrl && !loading && !baselineLoading && (
              <iframe
                key={displayedPdfUrl}
                src={displayedPdfUrl + "#toolbar=0&navpanes=0&view=FitH"}
                title="Resume PDF"
                className="w-full h-full"
              />
            )}
          </div>
        </div>
      </section>

      {showDiff && latest && (
        <ChangesModal
          title={`Changes — ${latest.subject} Resume V${versions.length}`}
          changes={latest.changes}
          onClose={() => setShowDiff(false)}
        />
      )}

    </main>
  );
}

function ChangesModal({
  title,
  changes,
  onClose,
}: {
  title: string;
  changes: Change[];
  onClose: () => void;
}) {
  const parsed = useMemo(
    () =>
      changes.map((c) => {
        const m = c.description.match(/^([^:]{1,80}):\s*(.+)$/);
        if (!m) return { where: null as string | null, what: c.description, line: c.line };
        return { where: m[1].trim(), what: m[2].trim(), line: c.line };
      }),
    [changes]
  );

  return (
    <div
      className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-neutral-950 border border-white/10 rounded-lg w-full max-w-2xl max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-white/10">
          <div className="text-sm font-medium">{title}</div>
          <button
            onClick={onClose}
            className="text-xs px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10"
          >
            Close
          </button>
        </div>
        <div className="flex-1 overflow-auto p-6">
          {changes.length === 0 ? (
            <div className="text-white/60 text-sm text-center">
              No change summary returned for this version.
            </div>
          ) : (
            <ul className="space-y-4">
              {parsed.map((c, i) => (
                <li key={i} className="flex gap-3">
                  <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <div className="text-sm leading-relaxed text-white/85">
                    {c.where && (
                      <span className="text-emerald-300 font-medium">{c.where}: </span>
                    )}
                    <span>{c.what}</span>
                    {c.line && (
                      <div className="mt-1.5 px-3 py-2 rounded bg-white/5 border border-white/10 text-xs text-white/70 font-mono whitespace-pre-wrap break-words">
                        {c.line}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
