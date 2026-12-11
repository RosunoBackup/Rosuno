"use client";

// The profile studio: the attorney's public profile, edited beside what
// clients will see (DEV-001; Attorney.dc.html, Public profile).
//
// The form's own values feed the canonical AttorneyCard and AttorneyProfile
// beside it, so the preview follows the name, headline, biography, practice
// areas and photo as they change, at desktop or phone width, and scrolls on
// its own. Writing saves itself shortly after the last keystroke (the
// existing saveDetails action; only the fields this stage lets the attorney
// change), with one quiet status line. A photograph of up to 20 MB is read in
// the browser (createImageBitmap), framed with a drag and a zoom, resized to a
// square, compressed to well under the stored limit and sent as soon as it is
// confirmed; it is drawn on a canvas, never turned into a URL (the page's
// Content-Security-Policy keeps images to the site's own origin), and details
// stored in the original file (such as location) never leave the browser. A
// configured acknowledgment that is an unresolved placeholder is never shown
// as consent (test-configuration.tsx).

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";

import type {
  AttorneyPhotoActionState,
  OwnPhotoView,
} from "../../../src/application/attorney-photo.ts";
import {
  INITIAL_PROFESSIONAL_STATE,
  type ProfessionalActionState,
} from "../../../src/application/attorney-professional.ts";
import { FormSubmit } from "../../../src/presentation/app-link.tsx";
import { AttorneyCard } from "../../../src/presentation/attorney-card.tsx";
import { AttorneyPortrait } from "../../../src/presentation/attorney-portrait.tsx";
import { AttorneyProfile } from "../../../src/presentation/attorney-profile.tsx";
import {
  Alert,
  AppLink,
  Button,
  Choice,
  TextAreaField,
  TextField,
} from "../../../src/presentation/design-system.tsx";
import type { PreviewFacts } from "../../../src/presentation/preview-facts.ts";
import {
  acknowledgmentLabelOf,
  isPlaceholderText,
} from "../../../src/presentation/test-configuration.tsx";
import { removePhoto, saveDetails, uploadPhoto } from "./actions.ts";
import { STUDIO_TABS, type StudioTab } from "./studio-tabs.ts";

const TAB_LABELS: Readonly<Record<StudioTab, string>> = Object.freeze({
  basics: "Basics",
  practice: "Practice",
  photo: "Photo",
});

const PREVIEWS = Object.freeze([
  ["profile", "Profile"],
  ["card", "Directory card"],
] as const);
type Preview = (typeof PREVIEWS)[number][0];
type Device = "desktop" | "phone";

const PHOTO_TYPES = ["image/png", "image/jpeg", "image/webp"];
// What an attorney may choose: a professional, high-resolution photograph.
const PHOTO_MAX_BYTES = 20 * 1024 * 1024;
const PHOTO_MIN_SIDE = 128;
// What is stored: a square, resized and compressed well under the limit.
const STORED_MAX_BYTES = 850_000;
const STORED_SIDES = [1024, 768, 512, 384] as const;
const FRAME = 320;
const INITIAL_PHOTO: AttorneyPhotoActionState = { status: "idle" };
const AUTOSAVE_MS = 900;

const trimmed = (value: string) => (value.trim() === "" ? null : value.trim());

type Frame = { zoom: number; x: number; y: number };

// Where the image sits in the square frame: covering it at zoom 1, never
// leaving an edge empty.
function framed(bitmap: ImageBitmap, frame: Frame) {
  const scale = (FRAME / Math.min(bitmap.width, bitmap.height)) * frame.zoom;
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  return {
    width,
    height,
    x: Math.min(0, Math.max(FRAME - width, frame.x)),
    y: Math.min(0, Math.max(FRAME - height, frame.y)),
  };
}

function centred(bitmap: ImageBitmap, zoom: number): Frame {
  const scale = (FRAME / Math.min(bitmap.width, bitmap.height)) * zoom;
  return {
    zoom,
    x: (FRAME - bitmap.width * scale) / 2,
    y: (FRAME - bitmap.height * scale) / 2,
  };
}

function drawn(
  canvas: HTMLCanvasElement,
  bitmap: ImageBitmap,
  frame: Frame,
): void {
  const context = canvas.getContext("2d");
  if (context === null) {
    return;
  }
  const place = framed(bitmap, frame);
  const k = canvas.width / FRAME;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(
    bitmap,
    place.x * k,
    place.y * k,
    place.width * k,
    place.height * k,
  );
}

function blobOf(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, type, quality);
  });
}

// The framed square, resized and compressed until it is well under the
// stored limit. WebP where the browser writes it, else JPEG.
async function storedPhotoOf(
  bitmap: ImageBitmap,
  frame: Frame,
): Promise<File | null> {
  for (const side of STORED_SIDES) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(side, Math.floor(framedSide(bitmap, frame)));
    canvas.height = canvas.width;
    drawn(canvas, bitmap, frame);
    for (const quality of [0.9, 0.82, 0.74, 0.66, 0.58, 0.5]) {
      const webp = await blobOf(canvas, "image/webp", quality);
      const blob =
        webp !== null && webp.type === "image/webp"
          ? webp
          : await blobOf(canvas, "image/jpeg", quality);
      if (blob !== null && blob.size > 0 && blob.size <= STORED_MAX_BYTES) {
        return new File(
          [blob],
          blob.type === "image/webp" ? "photo.webp" : "photo.jpg",
          {
            type: blob.type,
          },
        );
      }
    }
  }
  return null;
}

// The side, in source pixels, of the part of the image the frame shows.
function framedSide(bitmap: ImageBitmap, frame: Frame): number {
  return Math.min(bitmap.width, bitmap.height) / frame.zoom;
}

// The chosen photograph in its square frame: drag to move, zoom to fit.
function PhotoFrame({
  bitmap,
  frame,
  onFrame,
}: {
  readonly bitmap: ImageBitmap;
  readonly frame: Frame;
  readonly onFrame: (next: Frame) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; from: Frame } | null>(null);
  useEffect(() => {
    if (canvas.current !== null) {
      drawn(canvas.current, bitmap, frame);
    }
  }, [bitmap, frame]);
  const place = framed(bitmap, frame);
  const move = (dx: number, dy: number, from: Frame) =>
    onFrame({ zoom: from.zoom, x: from.x + dx, y: from.y + dy });
  return (
    <canvas
      ref={canvas}
      className="rz-portrait__img rz-pstudio__canvas rz-pstudio__frame"
      width={FRAME * 2}
      height={FRAME * 2}
      role="img"
      tabIndex={0}
      aria-label="Your photo. Drag to move it, or use the arrow keys."
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          x: event.clientX,
          y: event.clientY,
          from: { zoom: frame.zoom, x: place.x, y: place.y },
        };
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (start === null) {
          return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        const k = FRAME / rect.width;
        move(
          (event.clientX - start.x) * k,
          (event.clientY - start.y) * k,
          start.from,
        );
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onKeyDown={(event) => {
        const step = 12;
        const delta: Record<string, [number, number]> = {
          ArrowLeft: [step, 0],
          ArrowRight: [-step, 0],
          ArrowUp: [0, step],
          ArrowDown: [0, -step],
        };
        const change = delta[event.key];
        if (change !== undefined) {
          event.preventDefault();
          move(change[0], change[1], {
            zoom: frame.zoom,
            x: place.x,
            y: place.y,
          });
        }
      }}
    />
  );
}

function photoProblemText(state: AttorneyPhotoActionState): string | null {
  switch (state.status) {
    case "image":
      return "This image can't be used. Choose a PNG, JPEG or WebP photograph that is at least 128 pixels wide and tall.";
    case "acknowledgment-required":
      return "Confirm the statement before your photo is sent.";
    case "not-offered":
      return "Profile photos aren't available on Rosuno yet.";
    case "rate-limited":
      return "Too many photos were sent today. Please try again tomorrow.";
    case "unconfirmed":
      return "Your photo may or may not have been saved. Refresh the page to see it.";
    case "step-up-required":
      return "Confirm your sign-in with your authenticator app, then try again.";
    case "sign-in-required":
      return "Your session has ended. Sign in again to continue.";
    case "denied":
    case "unavailable":
      return "Your photo couldn't be saved right now. Please try again later.";
    default:
      return null;
  }
}

function detailsProblemText(state: ProfessionalActionState): string | null {
  switch (state.status) {
    case "invalid":
      return (
        state.fieldErrors.headline?.[0] ??
        state.fieldErrors.bio?.[0] ??
        state.fieldErrors.display_name?.[0] ??
        "Some details need attention before they can be saved."
      );
    case "locked":
      return "These details can't be changed at your application's current stage.";
    case "step-up-required":
      return "Confirm your sign-in with your authenticator app, then try again.";
    case "sign-in-required":
      return "Your session has ended. Sign in again to continue.";
    case "saved":
    case "idle":
      return null;
    default:
      return "Your changes couldn't be saved right now. Please try again.";
  }
}

export function ProfileStudio({
  facts,
  displayName,
  yearsExperience,
  headline: savedHeadline,
  bio: savedBio,
  nameEditable,
  detailsEditable,
  photo,
  practiceHref,
  personalHref,
  testEnvironment,
  initialTab = "basics",
}: {
  readonly facts: PreviewFacts;
  readonly displayName: string;
  readonly yearsExperience: string;
  readonly headline: string;
  readonly bio: string;
  // The name is the attorney's to change here.
  readonly nameEditable: boolean;
  // The headline and biography can be saved at this stage.
  readonly detailsEditable: boolean;
  readonly photo: OwnPhotoView;
  readonly practiceHref: string;
  readonly personalHref: string | null;
  readonly testEnvironment: boolean;
  readonly initialTab?: StudioTab;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [preview, setPreview] = useState<Preview>("profile");
  const [device, setDevice] = useState<Device>("desktop");
  // On a phone the preview folds behind one line (open on wider screens,
  // where it sits beside the editor).
  const [previewOpen, setPreviewOpen] = useState(true);
  useEffect(() => {
    if (window.matchMedia("(max-width: 700px)").matches) {
      setPreviewOpen(false);
    }
  }, []);
  const [name, setName] = useState(displayName);
  const [headline, setHeadline] = useState(savedHeadline);
  const [bio, setBio] = useState(savedBio);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [frame, setFrame] = useState<Frame>({ zoom: 1, x: 0, y: 0 });
  // The photograph just sent, shown at once while the page catches up.
  const [sent, setSent] = useState<ImageBitmap | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [sending, setSending] = useState(false);
  const [detailsState, setDetailsState] = useState<ProfessionalActionState>(
    INITIAL_PROFESSIONAL_STATE,
  );
  const [saving, setSaving] = useState(false);
  const [photoState, setPhotoState] =
    useState<AttorneyPhotoActionState>(INITIAL_PHOTO);
  const [removeState, removeAction, removing] = useActionState(
    removePhoto,
    INITIAL_PHOTO,
  );
  const fileInput = useRef<HTMLInputElement>(null);
  const savedValues = useRef({
    name: displayName,
    headline: savedHeadline,
    bio: savedBio,
  });

  const ready = photo.status === "ready" ? photo : null;
  const offered = ready?.configuration.outcome === "selected";
  const acknowledgmentText = ready?.configuration.acknowledgmentText ?? null;
  // A placeholder acknowledgment is development configuration, not consent:
  // on Staging it is met silently; in Production it can't be met at all.
  const placeholderAck =
    acknowledgmentText !== null && isPlaceholderText(acknowledgmentText);
  const acknowledgmentLabel =
    acknowledgmentText === null || placeholderAck
      ? null
      : acknowledgmentLabelOf(acknowledgmentText, testEnvironment);
  const uploadBlocked = placeholderAck && !testEnvironment;
  const needsConsent = acknowledgmentLabel !== null;

  useEffect(
    () => () => {
      bitmap?.close();
    },
    [bitmap],
  );
  useEffect(
    () => () => {
      sent?.close();
    },
    [sent],
  );

  // Saves the details shortly after the last change.
  const dirty =
    (nameEditable && name !== savedValues.current.name) ||
    headline !== savedValues.current.headline ||
    bio !== savedValues.current.bio;
  useEffect(() => {
    if (!detailsEditable || !dirty) {
      return;
    }
    const timer = setTimeout(() => {
      void (async () => {
        const attempt = { name, headline, bio };
        setSaving(true);
        const form = new FormData();
        if (nameEditable) {
          form.set("display_name", attempt.name);
        }
        form.set("headline", attempt.headline);
        form.set("bio", attempt.bio);
        try {
          const result = await saveDetails(INITIAL_PROFESSIONAL_STATE, form);
          setDetailsState(result);
          if (result.status === "saved") {
            savedValues.current = attempt;
          }
        } finally {
          setSaving(false);
        }
      })();
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [name, headline, bio, dirty, detailsEditable, nameEditable]);

  const choose = async (chosen: File | null) => {
    setFileProblem(null);
    setPhotoState(INITIAL_PHOTO);
    if (chosen === null) {
      return;
    }
    if (!PHOTO_TYPES.includes(chosen.type)) {
      setFileProblem(
        "Use a PNG, JPEG or WebP image. SVG and GIF aren't accepted.",
      );
      return;
    }
    if (chosen.size < 1 || chosen.size > PHOTO_MAX_BYTES) {
      setFileProblem("Use a photo of at most 20 MB.");
      return;
    }
    try {
      const decoded = await createImageBitmap(chosen);
      if (decoded.width < PHOTO_MIN_SIDE || decoded.height < PHOTO_MIN_SIDE) {
        decoded.close();
        setFileProblem("Use a photo at least 128 pixels wide and tall.");
        return;
      }
      setFrame(centred(decoded, 1));
      setBitmap(decoded);
    } catch {
      setFileProblem(
        "This image couldn't be read. Try another PNG, JPEG or WebP file.",
      );
    }
  };

  const cancelPhoto = () => {
    setBitmap(null);
    setFileProblem(null);
    setAcknowledged(false);
    if (fileInput.current !== null) {
      fileInput.current.value = "";
    }
  };

  const zoomTo = (zoom: number) => {
    if (bitmap === null) {
      return;
    }
    const before = framed(bitmap, frame);
    const centreX = (FRAME / 2 - before.x) / before.width;
    const centreY = (FRAME / 2 - before.y) / before.height;
    const scale = (FRAME / Math.min(bitmap.width, bitmap.height)) * zoom;
    setFrame({
      zoom,
      x: FRAME / 2 - centreX * bitmap.width * scale,
      y: FRAME / 2 - centreY * bitmap.height * scale,
    });
  };

  // Resizes, compresses and sends the framed photograph.
  const sendPhoto = async () => {
    if (bitmap === null) {
      return;
    }
    if (uploadBlocked) {
      setFileProblem("Photo uploads aren't available yet.");
      return;
    }
    if (needsConsent && !acknowledged) {
      setFileProblem("Confirm the statement before your photo is sent.");
      return;
    }
    setSending(true);
    setFileProblem(null);
    try {
      const file = await storedPhotoOf(bitmap, frame);
      if (file === null) {
        setFileProblem("This photo couldn't be prepared. Try another one.");
        return;
      }
      const form = new FormData();
      form.set("photo", file);
      if (acknowledgmentText !== null) {
        form.set("acknowledged", "yes");
      }
      const result = await uploadPhoto(INITIAL_PHOTO, form);
      setPhotoState(result);
      if (result.status === "saved") {
        const shown = await createImageBitmap(file);
        setSent(shown);
        cancelPhoto();
        router.refresh();
      }
    } finally {
      setSending(false);
    }
  };

  const shownName = trimmed(name) ?? "Your name";
  const years = /^\d+$/.test(yearsExperience) ? Number(yearsExperience) : null;
  const href = facts.profileHref ?? "#profile-studio";
  const portrait =
    bitmap === null ? null : (
      <PhotoCanvasPreview bitmap={bitmap} frame={frame} />
    );
  const sentPortrait =
    sent === null ? null : (
      <PhotoCanvasPreview bitmap={sent} frame={centred(sent, 1)} />
    );
  const shown = portrait ?? sentPortrait;
  // The attorney's own photo (a private preview while it waits for review).
  const ownPhoto = ready?.photo?.path ?? facts.photoUrl;
  const card = (
    <AttorneyCard
      entry={{
        attorneyId: facts.attorneyId,
        displayName: shownName,
        headline: trimmed(headline),
        yearsExperience: years,
        practiceAreas: facts.practiceAreas,
        availableNow: facts.availableNow,
        scheduledAvailability: facts.scheduledAvailability,
      }}
      jurisdictionName={facts.jurisdiction}
      profileHref={href}
      photoUrl={ownPhoto}
      details={facts.details}
      focus={facts.focus ?? null}
      interactive={false}
      portrait={shown}
    />
  );
  const basicsDone = trimmed(headline) !== null && trimmed(bio) !== null;
  const photoStatus =
    bitmap !== null
      ? "Choosing"
      : ready?.photo?.state === "published"
        ? "Approved"
        : ready?.photo?.state === "pending_review"
          ? "In review"
          : ready?.photo?.state === "rejected"
            ? "Not approved"
            : offered
              ? "To add"
              : "Not offered";
  const detailsProblem = detailsProblemText(detailsState);
  const photoProblem = fileProblem ?? photoProblemText(photoState);
  const status = saving
    ? "Saving…"
    : dirty
      ? "Saving soon…"
      : detailsState.status === "saved"
        ? "All changes saved"
        : "";

  return (
    <div className="rz rz-pstudio" id="profile-studio">
      <section className="rz-pstudio__edit" aria-label="Profile editor">
        <div className="rz-pstudio__head">
          <span className={facts.listed ? "pill ok" : "pill muted"}>
            <i aria-hidden="true"></i>
            {facts.listed ? "Live" : "Not shown to clients yet"}
          </span>
          <span className="grow"></span>
          <span className="xs subtle" role="status" aria-live="polite">
            {status}
          </span>
        </div>
        <div
          className="seg rz-pstudio__tabs"
          role="tablist"
          aria-label="Profile"
        >
          {STUDIO_TABS.filter(
            (value) => value !== "photo" || photoStatus !== "Not offered",
          ).map((value) => (
            <button
              type="button"
              role="tab"
              key={value}
              id={`studio-tab-${value}`}
              aria-selected={tab === value}
              aria-controls={`studio-panel-${value}`}
              className={tab === value ? "on" : undefined}
              onClick={() => setTab(value)}
            >
              {TAB_LABELS[value]}
              <span className="rz-pstudio__chip">
                {value === "basics"
                  ? basicsDone
                    ? "Done"
                    : "To add"
                  : value === "practice"
                    ? `${facts.practiceAreas.length}`
                    : photoStatus}
              </span>
            </button>
          ))}
        </div>
        {detailsProblem === null ? null : (
          <Alert tone="error" title="Not saved" role="alert">
            {detailsProblem}
          </Alert>
        )}
        <div
          className="rz-pstudio__panel"
          role="tabpanel"
          id={`studio-panel-${tab}`}
          aria-labelledby={`studio-tab-${tab}`}
        >
          {tab === "basics" ? (
            <>
              {nameEditable ? (
                <TextField
                  id="studio-name"
                  label="Name shown to clients"
                  hint="Usually your full professional name."
                  value={name}
                  onChange={(event) => setName(event.currentTarget.value)}
                  maxLength={120}
                  autoComplete="name"
                />
              ) : (
                <div className="rz-pstudio__fixed">
                  <span className="xs subtle">Name and experience</span>
                  <span className="sm">
                    {`${displayName || "Name not added yet"}${
                      years === null
                        ? ""
                        : ` · ${years} ${years === 1 ? "year" : "years"} in practice`
                    }`}
                  </span>
                  {personalHref === null ? null : (
                    <AppLink
                      className="link xs"
                      href={personalHref}
                      data-section-link=""
                    >
                      Change in Personal information
                    </AppLink>
                  )}
                </div>
              )}
              <TextField
                id="studio-headline"
                label="Professional headline"
                hint={`One line on how you help clients · ${headline.length} / 160`}
                value={headline}
                onChange={(event) => setHeadline(event.currentTarget.value)}
                maxLength={160}
                disabled={!detailsEditable}
              />
              <TextAreaField
                id="studio-bio"
                label="Biography"
                hint={`Plain language helps clients. Avoid promising outcomes · ${bio.length} / 2000`}
                value={bio}
                onChange={(event) => setBio(event.currentTarget.value)}
                maxLength={2000}
                rows={8}
                disabled={!detailsEditable}
              />
            </>
          ) : null}
          {tab === "practice" ? (
            <>
              {facts.focus === undefined || facts.focus.length === 0 ? (
                <p className="sm muted">
                  {facts.practiceAreas.length === 0
                    ? "No practice area chosen yet."
                    : facts.practiceAreas.join(", ")}
                </p>
              ) : (
                <ul className="rz-pstudio__areas">
                  {facts.focus.map((area) => (
                    <li key={area.practiceArea}>
                      <span className="sm l-fw600">{area.practiceArea}</span>
                      {area.specializations.length === 0 ? null : (
                        <span className="xs muted">
                          {area.specializations.join(" · ")}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <p className="xs subtle">
                Rosuno approves each practice area separately. An approval lets
                you offer an area on Rosuno; it isn&apos;t a licence or a
                specialist certification.
              </p>
              <AppLink
                className="link sm"
                href={practiceHref}
                data-section-link=""
              >
                Manage practice areas
              </AppLink>
            </>
          ) : null}
          {tab === "photo" ? (
            ready === null ? (
              <p className="sm muted">
                {photo.status === "unavailable"
                  ? "Your profile photo can't be read right now."
                  : "Profile photos aren't available for this account."}
              </p>
            ) : !offered ? (
              <p className="sm muted">
                Profile photos aren&apos;t available on Rosuno yet. Your profile
                shows your initials.
              </p>
            ) : (
              <div className="rz-pstudio__photo">
                <div
                  className={
                    bitmap === null
                      ? "rz-pstudio__thumb rz-portrait"
                      : "rz-pstudio__thumb rz-pstudio__thumb--frame rz-portrait"
                  }
                >
                  {bitmap !== null ? (
                    <PhotoFrame
                      bitmap={bitmap}
                      frame={frame}
                      onFrame={setFrame}
                    />
                  ) : (
                    (sentPortrait ?? (
                      <AttorneyPortrait name={shownName} photoUrl={ownPhoto} />
                    ))
                  )}
                </div>
                <div className="rz-pstudio__photoside">
                  {bitmap === null ? (
                    <p className="xs muted">
                      {ready.photo?.state === "pending_review"
                        ? "Waiting for Rosuno review: only you and Rosuno can see it."
                        : ready.photo?.state === "rejected"
                          ? "Rosuno didn't approve this photo. Choose another."
                          : ready.photo?.state === "published"
                            ? "Approved: shown on your card and profile when you're live."
                            : "A clear, recent head-and-shoulders photo works best."}
                    </p>
                  ) : (
                    <>
                      <label className="xs muted" htmlFor="studio-zoom">
                        Drag the photo to move it. Zoom to fit your face.
                      </label>
                      <input
                        id="studio-zoom"
                        className="rz-pstudio__zoom"
                        type="range"
                        min={1}
                        max={3}
                        step={0.02}
                        value={frame.zoom}
                        onChange={(event) =>
                          zoomTo(Number(event.currentTarget.value))
                        }
                      />
                      {needsConsent ? (
                        <Choice
                          type="checkbox"
                          checked={acknowledged}
                          onChange={(event) =>
                            setAcknowledged(event.currentTarget.checked)
                          }
                          label={acknowledgmentLabel}
                        />
                      ) : null}
                      <div className="row g8">
                        <Button
                          variant="primary"
                          type="button"
                          disabled={sending}
                          onClick={() => {
                            void sendPhoto();
                          }}
                        >
                          {sending ? "Uploading…" : "Use this photo"}
                        </Button>
                        <Button
                          variant="tertiary"
                          type="button"
                          disabled={sending}
                          onClick={cancelPhoto}
                        >
                          Cancel
                        </Button>
                      </div>
                    </>
                  )}
                  {bitmap !== null ? null : (
                    <label className="btn btn-line btn-sm rz-pstudio__pick">
                      {ready.photo === null && sent === null
                        ? "Choose a photo"
                        : "Replace photo"}
                      <input
                        ref={fileInput}
                        className="rz-pstudio__file"
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(event) => {
                          void choose(event.currentTarget.files?.[0] ?? null);
                        }}
                      />
                    </label>
                  )}
                  {bitmap !== null ? null : (
                    <p className="xs subtle">
                      PNG, JPEG or WebP, up to 20 MB. Rosuno crops, resizes and
                      compresses it for you and removes details stored in the
                      file, such as location.
                    </p>
                  )}
                  {ready.photo === null || bitmap !== null ? null : (
                    <form action={removeAction}>
                      <input type="hidden" name="intent" value="remove" />
                      <FormSubmit
                        className="link xs rz-pstudio__remove"
                        disabled={removing}
                      >
                        Remove photo
                      </FormSubmit>
                    </form>
                  )}
                  {photoProblem === null ? null : (
                    <p className="err xs" role="alert">
                      {photoProblem}
                    </p>
                  )}
                  {removeState.status === "saved" ? (
                    <p className="xs subtle" role="status">
                      Photo removed.
                    </p>
                  ) : null}
                </div>
              </div>
            )
          ) : null}
        </div>
      </section>
      <details
        className="rz-pstudio__prev"
        aria-label="Client preview"
        open={previewOpen}
        onToggle={(event) => setPreviewOpen(event.currentTarget.open)}
      >
        <summary className="rz-pstudio__fold">Preview what clients see</summary>
        <div className="rz-pstudio__bar">
          <div className="seg w-segsm" role="group" aria-label="Preview">
            {PREVIEWS.map(([value, label]) => (
              <button
                type="button"
                key={value}
                className={preview === value ? "on" : undefined}
                aria-pressed={preview === value}
                onClick={() => setPreview(value)}
              >
                {label}
              </button>
            ))}
          </div>
          {preview === "profile" ? (
            <div className="seg w-segsm" role="group" aria-label="Screen">
              {(
                [
                  ["desktop", "Desktop"],
                  ["phone", "Phone"],
                ] as const
              ).map(([value, label]) => (
                <button
                  type="button"
                  key={value}
                  className={device === value ? "on" : undefined}
                  aria-pressed={device === value}
                  onClick={() => setDevice(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div
          className="rz-pstudio__stage"
          data-preview={preview}
          data-device={preview === "profile" ? device : "desktop"}
        >
          {preview === "profile" ? (
            <div className="rz rz-pf-preview rz-pstudio__screen">
              <AttorneyProfile
                titleId="studio-preview-title"
                title={
                  <h3
                    className="h2 l-fs32-mt12 rz-pf-name"
                    id="studio-preview-title"
                  >
                    {shownName}
                  </h3>
                }
                content={{
                  name: shownName,
                  headline: trimmed(headline),
                  bio: trimmed(bio),
                  yearsExperience: years,
                  practiceAreas: facts.practiceAreas,
                  areaDetails: facts.areaDetails ?? [],
                  licensedIn: facts.licensedIn ?? [facts.jurisdiction],
                  availableNow: facts.availableNow,
                  nextOpening: facts.details?.nextWindowStart ?? null,
                  offers: facts.details?.offers ?? [],
                  photoUrl: ownPhoto,
                  reviews: null,
                }}
                booking={null}
                portrait={shown}
              />
            </div>
          ) : (
            <div className="rz-pstudio__card">{card}</div>
          )}
        </div>
      </details>
    </div>
  );
}

// The framed photograph as the portrait in the preview and the thumbnail.
function PhotoCanvasPreview({
  bitmap,
  frame,
}: {
  readonly bitmap: ImageBitmap;
  readonly frame: Frame;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvas.current !== null) {
      drawn(canvas.current, bitmap, frame);
    }
  }, [bitmap, frame]);
  return (
    <canvas
      ref={canvas}
      className="rz-portrait__img rz-pstudio__canvas"
      width={480}
      height={480}
      aria-hidden="true"
    />
  );
}
