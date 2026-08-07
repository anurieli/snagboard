"use client";

// ============================================================================
// VOICE NOTES AND SCREEN RECORDINGS
// ============================================================================
// Typed words are the only thing the matcher can read, so text stays required.
// But some bugs are far cheaper to show than to describe, and a 20-second clip
// of someone reproducing one is the highest-signal artifact in this system.
//
// Note that dictation (useDictation.ts) and a voice note (here) are different
// things and both are worth having. Dictation puts WORDS in the report, which
// means triage, deduplication, and the changelog check can all read them. A
// voice note attaches AUDIO: tone, hesitation, the detail they would not have
// bothered to type, none of which any of those three can see. One is input, the
// other is evidence.
//
// Everything degrades rather than breaks. In a WebView, an embedded browser, or
// over plain HTTP, `getUserMedia` and `getDisplayMedia` are simply missing; the
// buttons render disabled with a reason instead of throwing.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from "react";

export type RecordingState = "idle" | "recording" | "done";

export interface Recording {
  blob: Blob;
  durationMs: number;
  url: string;
}

export interface MediaCapture {
  voice: RecordingState;
  voiceSeconds: number;
  voiceNote: Recording | null;
  voiceSupported: boolean;
  startVoice(): Promise<void>;
  stopVoice(): void;
  clearVoice(): void;

  screen: RecordingState;
  screenSeconds: number;
  screenRecording: Recording | null;
  screenSupported: boolean;
  screenLimitSeconds: number;
  startScreen(): Promise<void>;
  stopScreen(): void;
  clearScreen(): void;

  /** True while either recorder is running. The composer minimises on this. */
  recording: boolean;
  error: string | null;
  clearError(): void;
  clearAll(): void;
}

export interface MediaCaptureOptions {
  /**
   * Hard stop for a screen recording. Default 30s.
   *
   * A cap is not a limitation, it is the feature. An untrimmed four-minute
   * clip is where a bug report goes to die: nobody watches it, and the ten
   * seconds that mattered are somewhere in the middle.
   */
  screenLimitSeconds?: number;
  /** Hard stop for a voice note. Default 120s. */
  voiceLimitSeconds?: number;
}

const hasUserMedia = () =>
  typeof navigator !== "undefined" &&
  Boolean(navigator.mediaDevices) &&
  typeof navigator.mediaDevices.getUserMedia === "function";

const hasDisplayMedia = () =>
  typeof navigator !== "undefined" &&
  Boolean(navigator.mediaDevices) &&
  typeof navigator.mediaDevices.getDisplayMedia === "function";

/** First mime type the browser will actually record, or undefined for its default. */
function pickMimeType(candidates: string[]): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

const AUDIO_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
const VIDEO_TYPES = ["video/webm;codecs=vp9", "video/webm", "video/mp4"];

export function useMediaCapture(options: MediaCaptureOptions = {}): MediaCapture {
  const screenLimitSeconds = options.screenLimitSeconds ?? 30;
  const voiceLimitSeconds = options.voiceLimitSeconds ?? 120;

  const [voice, setVoice] = useState<RecordingState>("idle");
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [voiceNote, setVoiceNote] = useState<Recording | null>(null);

  const [screen, setScreen] = useState<RecordingState>("idle");
  const [screenSeconds, setScreenSeconds] = useState(0);
  const [screenRecording, setScreenRecording] = useState<Recording | null>(null);

  const [error, setError] = useState<string | null>(null);

  // One shape for both recorders, so start/stop/cleanup is written once.
  type Rig = {
    recorder: MediaRecorder;
    stream: MediaStream;
    chunks: Blob[];
    timer: ReturnType<typeof setInterval> | null;
  };
  const voiceRig = useRef<Rig | null>(null);
  const screenRig = useRef<Rig | null>(null);

  const tearDown = (rig: Rig | null) => {
    if (!rig) return;
    if (rig.timer) clearInterval(rig.timer);
    if (rig.recorder.state === "recording") rig.recorder.stop();
    rig.stream.getTracks().forEach((track) => track.stop());
  };

  // A live MediaRecorder and an open camera indicator must not outlive the
  // component. This is the unmount path, so it runs even if the page navigates
  // mid-recording.
  useEffect(() => {
    return () => {
      tearDown(voiceRig.current);
      tearDown(screenRig.current);
      voiceRig.current = null;
      screenRig.current = null;
    };
  }, []);

  const start = useCallback(
    async (
      which: "voice" | "screen",
      getStream: () => Promise<MediaStream>,
      mimeTypes: string[],
      limitSeconds: number,
      setState: (state: RecordingState) => void,
      setSeconds: (seconds: number) => void,
      setResult: (recording: Recording) => void,
    ) => {
      setError(null);
      const slot = which === "voice" ? voiceRig : screenRig;
      if (slot.current) return;

      let stream: MediaStream;
      try {
        stream = await getStream();
      } catch (cause) {
        // Cancelling the browser's own picker is the common case and is not an
        // error worth shouting about.
        const message = cause instanceof Error ? cause.message : String(cause);
        const aborted = cause instanceof Error && /denied|abort|dismiss/i.test(cause.name + message);
        setError(
          aborted
            ? null
            : which === "voice"
              ? `Could not use the microphone: ${message}`
              : `Could not record the screen: ${message}`,
        );
        return;
      }

      const mimeType = pickMimeType(mimeTypes);
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      const rig: Rig = { recorder, stream, chunks: [], timer: null };
      slot.current = rig;

      const startedAt = Date.now();

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) rig.chunks.push(event.data);
      };

      recorder.onstop = () => {
        if (rig.timer) clearInterval(rig.timer);
        stream.getTracks().forEach((track) => track.stop());
        slot.current = null;
        const blob = new Blob(rig.chunks, {
          type: recorder.mimeType || (which === "voice" ? "audio/webm" : "video/webm"),
        });
        if (blob.size === 0) {
          setState("idle");
          return;
        }
        setResult({ blob, durationMs: Date.now() - startedAt, url: URL.createObjectURL(blob) });
        setState("done");
      };

      // Stopping the share from the browser's own bar must end the recording,
      // not leave a recorder running against a dead track.
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        if (recorder.state === "recording") recorder.stop();
      });

      // Timeslice so a crash still leaves usable chunks behind.
      recorder.start(250);
      setState("recording");
      setSeconds(0);

      let elapsed = 0;
      rig.timer = setInterval(() => {
        elapsed += 1;
        setSeconds(elapsed);
        if (elapsed >= limitSeconds && recorder.state === "recording") recorder.stop();
      }, 1000);
    },
    [],
  );

  const startVoice = useCallback(async () => {
    if (!hasUserMedia()) {
      setError("No microphone here. Type it instead.");
      return;
    }
    await start(
      "voice",
      () => navigator.mediaDevices.getUserMedia({ audio: true }),
      AUDIO_TYPES,
      voiceLimitSeconds,
      setVoice,
      setVoiceSeconds,
      setVoiceNote,
    );
  }, [start, voiceLimitSeconds]);

  const startScreen = useCallback(async () => {
    if (!hasDisplayMedia()) {
      setError("Screen recording is not available here. Attach a screenshot instead.");
      return;
    }
    await start(
      "screen",
      () => navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }),
      VIDEO_TYPES,
      screenLimitSeconds,
      setScreen,
      setScreenSeconds,
      setScreenRecording,
    );
  }, [start, screenLimitSeconds]);

  const stopVoice = useCallback(() => {
    if (voiceRig.current?.recorder.state === "recording") voiceRig.current.recorder.stop();
  }, []);

  const stopScreen = useCallback(() => {
    if (screenRig.current?.recorder.state === "recording") screenRig.current.recorder.stop();
  }, []);

  const clearVoice = useCallback(() => {
    stopVoice();
    setVoiceNote((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
    setVoice("idle");
    setVoiceSeconds(0);
  }, [stopVoice]);

  const clearScreen = useCallback(() => {
    stopScreen();
    setScreenRecording((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
    setScreen("idle");
    setScreenSeconds(0);
  }, [stopScreen]);

  const clearAll = useCallback(() => {
    clearVoice();
    clearScreen();
    setError(null);
  }, [clearVoice, clearScreen]);

  return {
    voice,
    voiceSeconds,
    voiceNote,
    voiceSupported: hasUserMedia(),
    startVoice,
    stopVoice,
    clearVoice,

    screen,
    screenSeconds,
    screenRecording,
    screenSupported: hasDisplayMedia(),
    screenLimitSeconds,
    startScreen,
    stopScreen,
    clearScreen,

    recording: voice === "recording" || screen === "recording",
    error,
    clearError: useCallback(() => setError(null), []),
    clearAll,
  };
}

/** `95` -> `1:35`. Exported because the recording bar and the board both need it. */
export function formatSeconds(total: number): string {
  const minutes = Math.floor(total / 60);
  const seconds = Math.floor(total % 60);
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
