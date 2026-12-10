"use client";

// The application's document upload (DEV-001, the application redesign).
//
// Choosing a file starts its upload; there is no separate Upload button.
// The file is prepared on the device first (a photo is shrunk to fit the
// platform's size ceiling), uploaded in the background, and shown as a
// preview with its size and a Replace control. A saved document stays saved
// across reloads: it is recognised from the server's own record and its
// preview is fetched again on demand. On a computer a file can be dropped on
// the frame; on a phone "Take a photo" opens the camera.
//
// The preview is drawn on a canvas from memory: the page's security policy
// allows images from its own origin only, so nothing is ever put in an img.

import { useCallback, useEffect, useRef, useState } from "react";

import { StrokeIcon } from "../../../../src/presentation/stroke-icon.tsx";
import { CheckMark } from "./ui.tsx";
import { drawPreview, prepareFile, sizeText } from "./prepare-file.ts";

export type SavedDocument = {
  readonly resourceId: string;
  readonly mimeType: string | null;
  readonly byteSize: number | null;
};

type Phase = "idle" | "preparing" | "uploading" | "error";

export function DocumentDrop({
  title,
  hint,
  saved,
  disabled = false,
  disabledNote,
  onUpload,
  onPreview,
  onRemove,
  invalid = false,
}: {
  readonly title: string;
  readonly hint?: string;
  readonly saved: SavedDocument | null;
  readonly disabled?: boolean;
  readonly disabledNote?: string;
  // Uploads the prepared file; answers null when saved, else a message.
  readonly onUpload: (file: File) => Promise<string | null>;
  // Reads a saved file for the preview; null when it can't be shown.
  readonly onPreview?: (
    resourceId: string,
  ) => Promise<{ readonly mimeType: string; readonly base64: string } | null>;
  // Removes the saved file; omitted where removal isn't offered.
  readonly onRemove?: () => Promise<string | null>;
  readonly invalid?: boolean;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [isPdf, setIsPdf] = useState(false);
  const [size, setSize] = useState<number | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const picker = useRef<HTMLInputElement | null>(null);
  const camera = useRef<HTMLInputElement | null>(null);
  const loaded = useRef<string | null>(null);

  // The preview of a document that was saved earlier (or on another device).
  useEffect(() => {
    if (saved === null || bitmap !== null || onPreview === undefined) {
      return;
    }
    if (loaded.current === saved.resourceId) {
      return;
    }
    loaded.current = saved.resourceId;
    let live = true;
    void (async () => {
      const got = await onPreview(saved.resourceId);
      if (!live || got === null) {
        if (live) {
          setIsPdf(true);
        }
        return;
      }
      try {
        const bytes = Uint8Array.from(atob(got.base64), (c) => c.charCodeAt(0));
        const made = await createImageBitmap(
          new Blob([bytes], { type: got.mimeType }),
        );
        if (live) {
          setBitmap(made);
          setSize(bytes.length);
        }
      } catch {
        if (live) {
          setIsPdf(true);
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [saved, bitmap, onPreview]);

  useEffect(() => {
    if (bitmap !== null && canvas.current !== null) {
      drawPreview(canvas.current, bitmap);
    }
  }, [bitmap, phase]);

  const take = useCallback(
    async (chosen: File | undefined) => {
      if (chosen === undefined || disabled) {
        return;
      }
      setMessage(null);
      setPhase("preparing");
      const prepared = await prepareFile(chosen);
      if (!prepared.ok) {
        setPhase("error");
        setMessage(prepared.message);
        return;
      }
      setPhase("uploading");
      const problem = await onUpload(prepared.file);
      if (problem !== null) {
        prepared.bitmap?.close();
        setPhase("error");
        setMessage(problem);
        return;
      }
      loaded.current = "local";
      setBitmap(prepared.bitmap);
      setIsPdf(prepared.mimeType === "application/pdf");
      setSize(prepared.file.size);
      setPhase("idle");
    },
    [disabled, onUpload],
  );

  const remove = async () => {
    if (onRemove === undefined) {
      return;
    }
    setPhase("uploading");
    const problem = await onRemove();
    if (problem !== null) {
      setPhase("error");
      setMessage(problem);
      return;
    }
    setBitmap(null);
    setIsPdf(false);
    setSize(null);
    loaded.current = null;
    setPhase("idle");
  };

  const busy = phase === "preparing" || phase === "uploading";
  const has = saved !== null;
  const shownSize = size ?? saved?.byteSize ?? null;

  return (
    <div
      className={`ap-drop${over ? " is-over" : ""}${has ? " has-file" : ""}${busy ? " is-busy" : ""}${phase === "error" || invalid ? " is-error" : ""}${disabled ? " is-disabled" : ""}`}
    >
      <button
        type="button"
        className="ap-drop-frame"
        disabled={disabled || busy}
        onClick={() => picker.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) {
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          void take(event.dataTransfer.files[0]);
        }}
        aria-label={has ? `Replace ${title}` : `Add ${title}`}
      >
        <span className="ap-drop-corner is-tl" />
        <span className="ap-drop-corner is-tr" />
        <span className="ap-drop-corner is-bl" />
        <span className="ap-drop-corner is-br" />
        {bitmap !== null ? (
          <canvas ref={canvas} className="ap-drop-canvas" aria-hidden="true" />
        ) : has && isPdf ? (
          <span className="ap-drop-empty">
            <StrokeIcon
              shapes={[
                { d: "M7 3h7l5 5v13H7z" },
                { d: "M14 3v5h5" },
                { d: "M10 13h6M10 17h6" },
              ]}
              size={26}
              strokeWidth="1.6"
            />
            <span>Document added</span>
          </span>
        ) : (
          <span className="ap-drop-empty">
            <StrokeIcon
              shapes={[
                { d: "M12 16V5" },
                { d: "M7.5 9.5L12 5l4.5 4.5" },
                { d: "M5 19h14" },
              ]}
              size={26}
              strokeWidth="1.6"
            />
            <span>
              {disabled
                ? (disabledNote ?? "Not available yet")
                : "Drop a file here, or choose one"}
            </span>
          </span>
        )}
        {busy ? <span className="ap-drop-bar" aria-hidden="true" /> : null}
      </button>
      <div className="ap-drop-meta">
        <div className="ap-drop-text">
          <b>{title}</b>
          <span
            className={`ap-drop-status${phase === "error" ? " is-error" : ""}`}
            role="status"
            aria-live="polite"
          >
            {phase === "preparing" ? (
              "Preparing…"
            ) : phase === "uploading" ? (
              "Uploading…"
            ) : phase === "error" ? (
              message
            ) : has ? (
              <>
                <CheckMark size={12} /> Saved
                {shownSize !== null ? ` · ${sizeText(shownSize)}` : ""}
              </>
            ) : (
              (hint ?? "JPEG, PNG or PDF")
            )}
          </span>
        </div>
        <div className="ap-drop-actions">
          <button
            type="button"
            className="ap-link"
            disabled={disabled || busy}
            onClick={() => picker.current?.click()}
          >
            {has ? "Replace" : "Choose file"}
          </button>
          <button
            type="button"
            className="ap-link ap-touch-only"
            disabled={disabled || busy}
            onClick={() => camera.current?.click()}
          >
            Take a photo
          </button>
          {has && onRemove !== undefined ? (
            <button
              type="button"
              className="ap-link is-quiet"
              disabled={disabled || busy}
              onClick={() => void remove()}
            >
              Remove
            </button>
          ) : null}
        </div>
      </div>
      <input
        ref={picker}
        className="ap-file"
        type="file"
        accept="image/*,application/pdf"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          void take(file);
        }}
      />
      <input
        ref={camera}
        className="ap-file"
        type="file"
        accept="image/*"
        capture="environment"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          void take(file);
        }}
      />
    </div>
  );
}
