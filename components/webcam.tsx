"use client";

import { useEffect, useRef, useState } from "react";
import type { ObjectDetection } from "@tensorflow-models/coco-ssd";
import { Video, VideoOff } from "lucide-react";
import { Status } from "./primitives";

let backend: Promise<void> | undefined;

async function loadDetector() {
  backend ??= (async () => {
    const tf = await import("@tensorflow/tfjs-core");
    await import("@tensorflow/tfjs-backend-cpu");
    try {
      await import("@tensorflow/tfjs-backend-webgl");
      if (!(await tf.setBackend("webgl"))) await tf.setBackend("cpu");
    } catch {
      await tf.setBackend("cpu");
    }
    await tf.ready();
  })().catch((error: unknown) => {
    backend = undefined;
    throw error;
  });
  await backend;
  const { load } = await import("@tensorflow-models/coco-ssd");
  return load({ base: "lite_mobilenet_v2" });
}

function cameraError(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError") return "Izinkan kamera di browser, lalu coba lagi.";
    if (error.name === "NotFoundError") return "Webcam belum terdeteksi. Periksa sambungan kamera.";
    if (error.name === "NotReadableError") return "Webcam sedang dipakai atau tidak dapat diakses.";
  }
  return "Webcam gagal dibuka. Periksa kamera dan coba lagi.";
}

export function WebcamFeed({ onCatSeen }: { onCatSeen: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState<"opening" | "loading" | "detecting" | "failed">("opening");
  const [confidence, setConfidence] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!running || !videoRef.current) return;
    const video = videoRef.current;
    let stopped = false;
    let media: MediaStream | undefined;
    let detector: ObjectDetection | undefined;
    let timer: number | undefined;
    let detecting = false;

    function ended() {
      setError("Sambungan webcam terputus. Hubungkan kamera dan coba lagi.");
      setRunning(false);
    }

    async function detect() {
      if (stopped || !detector) return;
      try {
        if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          detecting = true;
          const objects = await detector.detect(video, 12, 0.5);
          if (stopped) return;
          const score = objects.reduce((best, object) => object.class === "cat" ? Math.max(best, object.score) : best, 0);
          setConfidence(score ? Math.round(score * 100) : null);
          if (score) onCatSeen();
        }
        timer = window.setTimeout(detect, 1000);
      } catch {
        if (!stopped) {
          setPhase("failed");
          setConfidence(null);
          detector.dispose();
          detector = undefined;
        }
      } finally {
        detecting = false;
        if (stopped) detector?.dispose();
      }
    }

    async function start() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError("Buka PawSense lewat HTTPS atau localhost untuk memakai webcam.");
        setRunning(false);
        return;
      }
      try {
        media = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15 } },
          audio: false,
        });
        if (stopped) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        media.getVideoTracks().forEach((track) => track.addEventListener("ended", ended));
        video.srcObject = media;
        await video.play();
      } catch (cause) {
        if (!stopped) {
          setError(cameraError(cause));
          setRunning(false);
        }
        return;
      }
      if (stopped) return;
      setPhase("loading");
      try {
        const loadedDetector = await loadDetector();
        if (stopped) {
          loadedDetector.dispose();
          return;
        }
        detector = loadedDetector;
        setPhase("detecting");
        void detect();
      } catch {
        if (!stopped) setPhase("failed");
      }
    }

    void start();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      media?.getTracks().forEach((track) => {
        track.removeEventListener("ended", ended);
        track.stop();
      });
      video.srcObject = null;
      if (!detecting) detector?.dispose();
    };
  }, [running, onCatSeen]);

  if (!running) return (
    <div className="empty camera-empty">
      <Video size={28} />
      {error ? <p role="alert">{error}</p> : <p>Arahkan webcam laptop ke area mangkuk.</p>}
      <button type="button" className="button subtle compact" onClick={() => {
        setPhase("opening");
        setConfidence(null);
        setError("");
        setRunning(true);
      }}><Video size={15} /> Aktifkan webcam</button>
    </div>
  );

  const label = phase === "opening" ? "Membuka webcam…" : phase === "loading" ? "Memuat model AI…" :
    phase === "failed" ? "Deteksi AI gagal dimuat" : confidence === null ? "Menunggu kucing" : "Kucing terdeteksi";

  return (
    <>
      <video className="webcam-video" ref={videoRef} muted playsInline aria-label="Video langsung webcam" />
      <div className="webcam-controls">
        <span role="status"><Status tone={confidence !== null ? "mint" : phase === "failed" ? "amber" : "muted"}>{label}</Status></span>
        {confidence !== null && <small>{confidence}% keyakinan model</small>}
        {phase === "failed" && <small>Periksa koneksi internet untuk memuat model, lalu aktifkan ulang webcam.</small>}
        <button type="button" className="button quiet compact" onClick={() => setRunning(false)}>
          <VideoOff size={15} /> Matikan
        </button>
      </div>
    </>
  );
}
