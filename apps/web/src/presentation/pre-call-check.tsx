"use client";

// DEV-001: the pre-call screen. Before the one Join action the person checks
// their camera, microphone and speakers here, in Rosuno's own words, so the
// call itself opens straight into the room (the room's own camera-and-mic
// waiting screen is switched off in each participant's meeting token). The
// check only reads the person's own devices in their own browser: nothing is
// recorded, stored or sent anywhere, and the devices are released as soon as
// this screen goes away (Join, or leaving the page).

import { useCallback, useEffect, useRef, useState } from "react";

import { MediaFrame, Stack, Text } from "./design-system.tsx";

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "asking" }
  | { readonly kind: "ready"; readonly camera: boolean; readonly mic: boolean }
  | { readonly kind: "blocked" }
  | { readonly kind: "unsupported" };

const LEVEL_INTERVAL_MS = 120;

export function PreCallCheck() {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [level, setLevel] = useState(0);
  const [played, setPlayed] = useState(false);
  const video = useRef<HTMLVideoElement | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const context = useRef<AudioContext | null>(null);
  const timer = useRef<number | null>(null);

  const release = useCallback(() => {
    if (timer.current !== null) {
      window.clearInterval(timer.current);
      timer.current = null;
    }
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    void context.current?.close().catch(() => undefined);
    context.current = null;
  }, []);

  useEffect(() => release, [release]);

  const start = useCallback(async () => {
    if (
      typeof navigator === "undefined" ||
      navigator.mediaDevices === undefined ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setPhase({ kind: "unsupported" });
      return;
    }
    release();
    setPhase({ kind: "asking" });
    let media: MediaStream | null = null;
    let camera = true;
    try {
      media = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true,
      });
    } catch {
      // The camera may be missing or refused while the microphone works.
      camera = false;
      try {
        media = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        setPhase({ kind: "blocked" });
        return;
      }
    }
    stream.current = media;
    if (camera && video.current !== null) {
      video.current.srcObject = media;
      void video.current.play().catch(() => undefined);
    }
    const mic = media.getAudioTracks().length > 0;
    if (mic) {
      try {
        const audio = new AudioContext();
        context.current = audio;
        const analyser = audio.createAnalyser();
        analyser.fftSize = 512;
        audio.createMediaStreamSource(media).connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        timer.current = window.setInterval(() => {
          analyser.getByteTimeDomainData(samples);
          let peak = 0;
          for (const sample of samples) {
            peak = Math.max(peak, Math.abs(sample - 128));
          }
          setLevel(Math.min(1, peak / 64));
        }, LEVEL_INTERVAL_MS);
      } catch {
        // No level meter; the preview and the sound test still work.
      }
    }
    setPhase({ kind: "ready", camera, mic });
  }, [release]);

  const playSound = useCallback(() => {
    try {
      const audio = new AudioContext();
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      gain.gain.value = 0.08;
      oscillator.frequency.value = 523;
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start();
      oscillator.stop(audio.currentTime + 0.6);
      oscillator.onended = () => void audio.close().catch(() => undefined);
      setPlayed(true);
    } catch {
      setPlayed(false);
    }
  }, []);

  return (
    <section aria-labelledby="precall-title" className="stack l-g8">
      <Stack gap="tight">
        <h3 className="h4" id="precall-title">
          Check your camera and microphone
        </h3>
        {phase.kind === "idle" ? (
          <>
            <Text size="small" tone="muted">
              Turn them on to see yourself and test your sound before you join.
              Nothing is recorded.
            </Text>
            <div>
              <button
                className="btn btn-line btn-sm"
                type="button"
                onClick={() => void start()}
              >
                Turn on camera and microphone
              </button>
            </div>
          </>
        ) : null}
        {phase.kind === "asking" ? (
          <Text size="small" tone="muted">
            Allow camera and microphone access in your browser to continue.
          </Text>
        ) : null}
        {phase.kind === "blocked" ? (
          <>
            <Text size="small">
              Your browser did not give access to a camera or microphone. Allow
              them for this site in the browser&apos;s address bar, then try
              again. You can still join and fix this inside the call.
            </Text>
            <div>
              <button
                className="btn btn-line btn-sm"
                type="button"
                onClick={() => void start()}
              >
                Try again
              </button>
            </div>
          </>
        ) : null}
        {phase.kind === "unsupported" ? (
          <Text size="small">
            This browser can&apos;t check devices here. You can still join and
            allow access inside the call.
          </Text>
        ) : null}
        <div hidden={phase.kind !== "ready" || !phase.camera}>
          <MediaFrame ratio="landscape">
            <video ref={video} muted playsInline aria-label="Your camera" />
          </MediaFrame>
        </div>
        {phase.kind === "ready" ? (
          <>
            <Text size="small">
              {phase.camera
                ? "Camera on. If you can see yourself, it works."
                : "No camera found. You can still join with audio."}
            </Text>
            {phase.mic ? (
              <label className="sm">
                Speak to test your microphone{" "}
                <meter min={0} max={1} low={0.05} value={level}>
                  {Math.round(level * 100)}%
                </meter>
              </label>
            ) : null}
            <div>
              <button
                className="btn btn-line btn-sm"
                type="button"
                onClick={playSound}
              >
                Play a test sound
              </button>{" "}
              {played ? (
                <span className="sm subtle" role="status">
                  Did you hear it? If not, check your speaker volume.
                </span>
              ) : null}
            </div>
          </>
        ) : null}
      </Stack>
    </section>
  );
}
