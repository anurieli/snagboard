// Dictation via the browser's built-in SpeechRecognition. No API key, no model,
// no audio ever leaves the device except through the browser's own service.
// Unsupported browsers (Firefox, most of them historically) get `supported:
// false` and the mic button is not rendered.
//
// Why bother: the highest-signal bug reports are the ones written in the ten
// seconds after someone hits the bug, and on a phone, typing is what stops
// people from filing at all.

import { useCallback, useEffect, useRef, useState } from "react";

type RecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  onend: (() => void) | null;
};

function getRecognitionClass(): (new () => RecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as any;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface Dictation {
  supported: boolean;
  listening: boolean;
  /** Text confirmed so far this session. */
  finalText: string;
  /** The words currently being guessed at. */
  interim: string;
  error: string | null;
  start(): void;
  /** Stops and returns everything heard this session. */
  stop(): string;
  reset(): void;
}

export function useDictation(lang = "en-US"): Dictation {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [finalText, setFinalText] = useState("");
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recognition = useRef<RecognitionLike | null>(null);
  const finalRef = useRef("");

  useEffect(() => {
    setSupported(getRecognitionClass() !== null);
    return () => recognition.current?.abort();
  }, []);

  const start = useCallback(() => {
    const Recognition = getRecognitionClass();
    if (!Recognition) return;
    setError(null);
    const instance = new Recognition();
    instance.continuous = true;
    instance.interimResults = true;
    instance.lang = lang;
    instance.onresult = (event: any) => {
      let pending = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          finalRef.current = `${finalRef.current} ${result[0].transcript}`.trim();
          setFinalText(finalRef.current);
        } else {
          pending += result[0].transcript;
        }
      }
      setInterim(pending);
    };
    instance.onerror = (event: any) => {
      setError(String(event?.error ?? "error"));
      setListening(false);
    };
    instance.onend = () => setListening(false);
    recognition.current = instance;
    instance.start();
    setListening(true);
  }, [lang]);

  const stop = useCallback(() => {
    recognition.current?.stop();
    setListening(false);
    setInterim("");
    return finalRef.current;
  }, []);

  const reset = useCallback(() => {
    finalRef.current = "";
    setFinalText("");
    setInterim("");
  }, []);

  return { supported, listening, finalText, interim, error, start, stop, reset };
}
