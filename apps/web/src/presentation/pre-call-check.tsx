"use client";

// DEV-001: the pre-call screen, from the owner's design (Room.dc.html,
// "Ready to join?"): the camera preview with microphone and camera switches
// on the left; on the right the camera and microphone pickers, the
// microphone level, a test sound and, below them, the one Join action (the
// children). The call itself then opens straight into the room (the room's
// own camera-and-mic waiting screen is switched off in each participant's
// meeting token). The check only reads the person's own devices in their own
// browser: nothing is recorded, stored or sent anywhere, and the devices are
// released as soon as this screen goes away (Join, or leaving the page).

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

type Device = { readonly id: string; readonly label: string };

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "asking" }
  | { readonly kind: "ready"; readonly camera: boolean; readonly mic: boolean }
  | { readonly kind: "blocked" }
  | { readonly kind: "unsupported" };

const BARS = 20;
const LEVEL_INTERVAL_MS = 120;
const BAR_INDEXES = Array.from({ length: BARS }, (_, index) => index);

export function PreCallCheck({ children }: { readonly children?: ReactNode }) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [cameras, setCameras] = useState<readonly Device[]>([]);
  const [mics, setMics] = useState<readonly Device[]>([]);
  const [cameraId, setCameraId] = useState("");
  const [micId, setMicId] = useState("");
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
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

  const start = useCallback(
    async (wantCamera: string, wantMic: string) => {
      const devices =
        typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
      if (devices === undefined || typeof devices.getUserMedia !== "function") {
        setPhase({ kind: "unsupported" });
        return;
      }
      release();
      setPhase({ kind: "asking" });
      const audio: MediaTrackConstraints | boolean =
        wantMic === "" ? true : { deviceId: { exact: wantMic } };
      const camera: MediaTrackConstraints | boolean =
        wantCamera === "" ? true : { deviceId: { exact: wantCamera } };
      let media: MediaStream | null = null;
      let withCamera = true;
      try {
        media = await devices.getUserMedia({ video: camera, audio });
      } catch {
        // The camera may be missing or refused while the microphone works.
        withCamera = false;
        try {
          media = await devices.getUserMedia({ audio });
        } catch {
          setPhase({ kind: "blocked" });
          return;
        }
      }
      stream.current = media;
      try {
        const all = await devices.enumerateDevices();
        const pick = (kind: MediaDeviceKind): readonly Device[] =>
          all
            .filter((d) => d.kind === kind && d.deviceId !== "")
            .map((d, index) => ({
              id: d.deviceId,
              label:
                d.label === ""
                  ? `${kind === "videoinput" ? "Camera" : "Microphone"} ${index + 1}`
                  : d.label,
            }));
        setCameras(pick("videoinput"));
        setMics(pick("audioinput"));
      } catch {
        // The pickers stay empty; the preview still works.
      }
      if (withCamera && video.current !== null) {
        video.current.srcObject = media;
        void video.current.play().catch(() => undefined);
      }
      const hasMic = media.getAudioTracks().length > 0;
      if (hasMic) {
        try {
          const ctx = new AudioContext();
          context.current = ctx;
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          ctx.createMediaStreamSource(media).connect(analyser);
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
      setCamOn(true);
      setMicOn(true);
      setPhase({ kind: "ready", camera: withCamera, mic: hasMic });
    },
    [release],
  );

  const toggle = (kind: "camera" | "mic") => {
    const tracks =
      kind === "camera"
        ? (stream.current?.getVideoTracks() ?? [])
        : (stream.current?.getAudioTracks() ?? []);
    const next = kind === "camera" ? !camOn : !micOn;
    tracks.forEach((track) => {
      track.enabled = next;
    });
    if (kind === "camera") {
      setCamOn(next);
    } else {
      setMicOn(next);
    }
  };

  const playSound = useCallback(() => {
    try {
      const ctx = new AudioContext();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.08;
      oscillator.frequency.value = 523;
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start();
      oscillator.stop(ctx.currentTime + 0.6);
      oscillator.onended = () => void ctx.close().catch(() => undefined);
      setPlayed(true);
    } catch {
      setPlayed(false);
    }
  }, []);

  const ready = phase.kind === "ready";
  const lit = Math.round(level * BARS);

  return (
    <section aria-labelledby="precall-title" className="rz-precall">
      <div className="rz-precall__stage">
        <figure className="rz-media" data-ratio="landscape">
          <div className="rz-media__content">
            <video
              ref={video}
              muted
              playsInline
              aria-label="Your camera"
              hidden={!ready || !phase.camera || !camOn}
            />
            {!ready || !phase.camera || !camOn ? (
              <p className="rz-precall__off sm" role="status">
                {phase.kind === "blocked"
                  ? "Camera blocked by your browser"
                  : ready && phase.camera
                    ? "Camera is off"
                    : "Your camera preview shows here"}
              </p>
            ) : null}
          </div>
        </figure>
        {ready ? (
          <div className="rz-precall__switches">
            {phase.mic ? (
              <button
                type="button"
                className="btn btn-line"
                aria-pressed={!micOn}
                onClick={() => toggle("mic")}
              >
                {micOn ? "Mute microphone" : "Unmute microphone"}
              </button>
            ) : null}
            {phase.camera ? (
              <button
                type="button"
                className="btn btn-line"
                aria-pressed={!camOn}
                onClick={() => toggle("camera")}
              >
                {camOn ? "Turn camera off" : "Turn camera on"}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="rz-precall__side">
        <h2 className="h2" id="precall-title">
          Ready to join?
        </h2>
        <p className="body">
          Check your camera and microphone. Nothing is recorded.
        </p>
        {phase.kind === "idle" ? (
          <div>
            <button
              className="btn btn-ink"
              type="button"
              onClick={() => void start(cameraId, micId)}
            >
              Turn on camera and microphone
            </button>
          </div>
        ) : null}
        {phase.kind === "asking" ? (
          <p className="sm" role="status">
            Allow camera and microphone access in your browser to continue.
          </p>
        ) : null}
        {phase.kind === "blocked" ? (
          <>
            <p className="sm rz-warn" role="alert">
              Your browser did not give access to a camera or microphone. Allow
              them for this site in the address bar, then try again. You can
              still join and fix this inside the call.
            </p>
            <div>
              <button
                className="btn btn-line"
                type="button"
                onClick={() => void start(cameraId, micId)}
              >
                Try again
              </button>
            </div>
          </>
        ) : null}
        {phase.kind === "unsupported" ? (
          <p className="sm" role="status">
            This browser can&apos;t check devices here. You can still join and
            allow access inside the call.
          </p>
        ) : null}
        {ready ? (
          <div className="rz-precall__fields">
            {phase.camera && cameras.length > 0 ? (
              <div className="fld">
                <label htmlFor="precall-camera">Camera</label>
                <select
                  id="precall-camera"
                  className="selx"
                  value={cameraId}
                  onChange={(event) => {
                    setCameraId(event.currentTarget.value);
                    void start(event.currentTarget.value, micId);
                  }}
                >
                  <option value="">Default camera</option>
                  {cameras.map((device) => (
                    <option key={device.id} value={device.id}>
                      {device.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            {phase.mic ? (
              <div className="fld">
                <label htmlFor="precall-mic">Microphone</label>
                <select
                  id="precall-mic"
                  className="selx"
                  value={micId}
                  onChange={(event) => {
                    setMicId(event.currentTarget.value);
                    void start(cameraId, event.currentTarget.value);
                  }}
                >
                  <option value="">Default microphone</option>
                  {mics.map((device) => (
                    <option key={device.id} value={device.id}>
                      {device.label}
                    </option>
                  ))}
                </select>
                <div className="rz-precall__bars">
                  {BAR_INDEXES.map((index) => (
                    <i
                      key={index}
                      data-lit={index < lit && micOn ? "1" : "0"}
                    ></i>
                  ))}
                  <span className="sr-only" role="status">
                    {`Microphone level ${Math.round(level * 100)} percent`}
                  </span>
                </div>
              </div>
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
            <p className="xs subtle">
              If you change devices later, you can do it inside the call too.
            </p>
          </div>
        ) : null}
        <div className="rz-precall__join">{children}</div>
      </div>
    </section>
  );
}
