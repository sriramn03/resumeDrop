"use client";

import { ChangeEvent, ClipboardEvent, useEffect, useMemo, useRef, useState } from "react";

type Change = { description: string; line: string };
type Version = { subject: string; tex: string; pdfUrl: string; changes: Change[] };
type Person = "sri" | "mike";
type StreamEvent =
  | { type: "phase"; label: string; progress: number }
  | { type: "rejected"; reason: string }
  | { type: "error"; message: string }
  | { type: "result"; tex: string; subject?: string; changes?: Change[]; pdfBase64: string };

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
  const [rejection, setRejection] = useState<string | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [images, setImages] = useState<{ dataUrl: string; name: string }[]>([]);
  const [progress, setProgress] = useState({ pct: 0, label: "" });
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
    if (mode === "tailored" && latest) return `${latest.subject} v${versions.length}`;
    return "Baseline";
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
    if (loading) return;
    if (!jd.trim() && images.length === 0) return;
    setLoading(true);
    setError(null);
    setRejection(null);
    setProgress({ pct: 0.01, label: "Submitting" });
    try {
      const res = await fetch("/api/tailor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jd, images: images.map((i) => i.dataUrl), person }),
      });
      if (!res.ok && !res.body) {
        throw new Error((await res.text()) || `Request failed: ${res.status}`);
      }
      if (!res.body) throw new Error("Server did not return a stream");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let result: Extract<StreamEvent, { type: "result" }> | null = null;
      let rejected: string | null = null;
      let errMsg: string | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          const t = line.trim();
          if (!t) continue;
          let evt: StreamEvent;
          try {
            evt = JSON.parse(t) as StreamEvent;
          } catch {
            continue;
          }
          if (evt.type === "phase") {
            setProgress({ pct: evt.progress, label: evt.label });
          } else if (evt.type === "rejected") {
            rejected = evt.reason;
          } else if (evt.type === "error") {
            errMsg = evt.message;
          } else if (evt.type === "result") {
            result = evt;
          }
        }
      }

      if (rejected) {
        setRejection(rejected);
        return;
      }
      if (errMsg) throw new Error(errMsg);
      if (!result) throw new Error("Stream ended without a result");

      const bytes = Uint8Array.from(atob(result.pdfBase64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const rawChanges = Array.isArray(result.changes) ? result.changes : [];
      const normalized: Change[] = rawChanges.map((c) =>
        typeof c === "string" ? { description: c, line: "" } : c
      );
      setProgress({ pct: 1, label: "Done" });
      setVersions((prev) => [
        ...prev,
        { subject: result!.subject || "Tailored", tex: result!.tex, pdfUrl: url, changes: normalized },
      ]);
      setMode("tailored");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setLoading(false);
      setTimeout(() => setProgress({ pct: 0, label: "" }), 600);
    }
  };

  const compileRef = useRef(compile);
  compileRef.current = compile;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        compileRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const revert = () => setMode("baseline");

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

  const saveBaseline = async (newTex: string) => {
    const res = await fetch("/api/baseline", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ person, tex: newTex }),
    });
    if (!res.ok) throw new Error(await res.text());
    const data = (await res.json()) as { ok: boolean; pdfBase64: string };
    const bytes = Uint8Array.from(atob(data.pdfBase64), (c) => c.charCodeAt(0));
    const blob = new Blob([bytes], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    setBaselineTex(newTex);
    if (baselinePdfUrl) URL.revokeObjectURL(baselinePdfUrl);
    setBaselinePdfUrl(url);
  };

  const btn = "px-2.5 py-1 text-xs border border-white/15 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed";

  return (
    <main className="min-h-screen flex flex-col bg-black text-white">
      <header className="flex items-center justify-between px-5 py-2.5 border-b border-white/15">
        <div className="flex items-center gap-3">
          <span className="text-sm font-mono">resumeDrop</span>
          <span className="text-xs text-white/50 font-mono">
            {mode === "tailored" ? `v${versions.length}` : "baseline"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex border border-white/15">
            {(Object.keys(PEOPLE) as Person[]).map((p) => (
              <button
                key={p}
                onClick={() => setPerson(p)}
                disabled={loading || baselineLoading || p === person}
                className={`px-2.5 py-1 text-xs ${
                  p === person ? "bg-white/15" : "hover:bg-white/10"
                } disabled:cursor-not-allowed`}
              >
                {PEOPLE[p].label}
              </button>
            ))}
          </div>
          <button
            onClick={() => setEditing(true)}
            disabled={loading || baselineLoading || !baselineTex}
            className={btn}
            title="Edit the underlying baseline LaTeX"
          >
            edit baseline
          </button>
          <button
            onClick={compile}
            disabled={loading || (!jd.trim() && images.length === 0)}
            className="px-3 py-1 text-xs font-medium bg-emerald-500 text-black hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed"
            title="Compile (Ctrl/Cmd + Enter)"
          >
            {loading ? "compiling..." : "compile"}
          </button>
        </div>
      </header>

      <div className="h-1 bg-white/5 relative overflow-hidden">
        <div
          className="absolute left-0 top-0 bottom-0 bg-emerald-500 transition-[width] duration-500 ease-out"
          style={{ width: `${Math.max(0, Math.min(1, progress.pct)) * 100}%` }}
        />
      </div>
      <div className="px-5 py-1 border-b border-white/15 text-[10px] uppercase tracking-wider font-mono text-white/50 min-h-[20px]">
        {progress.label && loading
          ? `${progress.label} · ${Math.round(progress.pct * 100)}%`
          : "ctrl/cmd + enter to compile"}
      </div>

      <section className="flex-1 grid grid-cols-1 md:grid-cols-2 min-h-0">
        <div className="p-4 border-r border-white/15 flex flex-col gap-2 min-h-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs uppercase tracking-wider text-white/50">job description</span>
            <button onClick={() => fileInputRef.current?.click()} className={btn}>
              {images.length > 0 ? `screenshots (${images.length})` : "attach screenshot"}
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
            placeholder="Paste job description (or paste a screenshot). Ctrl/Cmd + Enter to compile."
            className="flex-1 min-h-[240px] resize-none bg-black border border-white/15 p-3 text-sm font-mono outline-none focus:border-white/40"
          />

          {images.length > 0 && (
            <div className="flex flex-col gap-1.5">
              {images.map((img, i) => (
                <div key={i} className="flex items-center gap-2 border border-white/15 p-1.5">
                  <img
                    src={img.dataUrl}
                    alt={img.name}
                    className="h-10 w-10 border border-white/15 object-cover"
                  />
                  <span className="text-xs text-white/60 truncate flex-1 font-mono">{img.name}</span>
                  <button onClick={() => removeImage(i)} className={btn}>
                    remove
                  </button>
                </div>
              ))}
            </div>
          )}

          {rejection && (
            <div className="text-xs text-amber-200 border border-amber-500/40 p-2 whitespace-pre-wrap font-mono">
              <div className="uppercase tracking-wider text-amber-300/80 mb-1">out of scope</div>
              {rejection}
            </div>
          )}

          {error && (
            <div className="text-xs text-red-300 border border-red-500/40 p-2 whitespace-pre-wrap max-h-40 overflow-auto font-mono">
              {error}
            </div>
          )}
        </div>

        <div className="flex flex-col min-h-0">
          <div className="flex items-center justify-between px-4 py-2 border-b border-white/15 gap-2 flex-wrap">
            <span className="text-xs uppercase tracking-wider text-white/60 font-mono truncate">
              {title}
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button onClick={download} disabled={!displayedPdfUrl} className={btn}>
                pdf
              </button>
              <button onClick={copyTex} disabled={!displayedTex} className={btn}>
                {copied ? "copied" : "copy .tex"}
              </button>
              {latest && (
                <button onClick={downloadTex} className={btn}>
                  .tex
                </button>
              )}
              {latest && mode === "tailored" && (
                <button onClick={() => setShowDiff(true)} className={btn}>
                  changes
                </button>
              )}
              {versions.length > 0 && mode === "tailored" && (
                <button onClick={revert} className={btn}>
                  baseline
                </button>
              )}
              {mode === "baseline" && versions.length > 0 && (
                <button onClick={() => setMode("tailored")} className={btn}>
                  v{versions.length}
                </button>
              )}
            </div>
          </div>
          <div className="flex-1 bg-neutral-900 relative min-h-[60vh]">
            {(baselineLoading || loading) && (
              <div className="absolute inset-0 z-10 bg-neutral-900 flex items-center justify-center text-white/60 text-xs font-mono">
                {loading ? progress.label || "tailoring..." : "compiling baseline..."}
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
          title={`${latest.subject} v${versions.length}`}
          changes={latest.changes}
          onClose={() => setShowDiff(false)}
        />
      )}

      {editing && baselineTex && (
        <BaselineEditor
          person={person}
          initial={baselineTex}
          onClose={() => setEditing(false)}
          onSave={saveBaseline}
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
      className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-black border border-white/20 w-full max-w-2xl max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-2 border-b border-white/15">
          <span className="text-xs uppercase tracking-wider font-mono text-white/70">{title}</span>
          <button onClick={onClose} className="px-2.5 py-1 text-xs border border-white/15 hover:bg-white/10">
            close
          </button>
        </div>
        <div className="flex-1 overflow-auto p-4">
          {changes.length === 0 ? (
            <div className="text-white/50 text-xs text-center font-mono">no changes recorded</div>
          ) : (
            <ul className="space-y-3">
              {parsed.map((c, i) => (
                <li key={i} className="text-sm leading-relaxed text-white/85">
                  {c.where && <span className="text-emerald-400 font-mono">{c.where}</span>}
                  {c.where && <span className="text-white/40"> · </span>}
                  <span>{c.what}</span>
                  {c.line && (
                    <div className="mt-1.5 px-2.5 py-2 border border-white/15 text-xs text-white/70 font-mono whitespace-pre-wrap break-words">
                      {c.line}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function BaselineEditor({
  person,
  initial,
  onClose,
  onSave,
}: {
  person: Person;
  initial: string;
  onClose: () => void;
  onSave: (tex: string) => Promise<void>;
}) {
  const [tex, setTex] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dirty = tex !== initial;

  const save = async () => {
    setSaving(true);
    setErr(null);
    try {
      await onSave(tex);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-black border border-white/20 w-full max-w-4xl h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-2 border-b border-white/15">
          <span className="text-xs uppercase tracking-wider font-mono text-white/70">
            edit baseline · {PEOPLE[person].label} {dirty ? "· modified" : ""}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={onClose}
              className="px-2.5 py-1 text-xs border border-white/15 hover:bg-white/10"
              disabled={saving}
            >
              cancel
            </button>
            <button
              onClick={save}
              disabled={saving || !dirty}
              className="px-2.5 py-1 text-xs font-medium bg-emerald-500 text-black hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {saving ? "saving..." : "save & compile"}
            </button>
          </div>
        </div>
        <textarea
          value={tex}
          onChange={(e) => setTex(e.target.value)}
          spellCheck={false}
          className="flex-1 bg-black text-white p-3 text-xs font-mono outline-none border-0 resize-none"
        />
        {err && (
          <div className="text-xs text-red-300 border-t border-red-500/40 p-2 whitespace-pre-wrap max-h-40 overflow-auto font-mono">
            {err}
          </div>
        )}
      </div>
    </div>
  );
}
