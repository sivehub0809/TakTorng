"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  CHAT_AUDIO_MAX_MS,
  CHAT_AUDIO_MIN_MS,
} from "@/lib/chat/constants";
import { baseMime, extensionForMime, validateAudioBlob } from "@/lib/chat/media";
import type { MessageKey } from "@/lib/i18n";

export interface VoiceRecordingResult {
  file: File;
  /** Base audio MIME type without codecs. */
  mime: string;
  durationMs: number;
}

interface UseVoiceRecorderOptions {
  onComplete: (result: VoiceRecordingResult) => void;
  onError: (key: MessageKey) => void;
}

const PREFERRED_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/ogg;codecs=opus",
];

function pickRecorderMime(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  if (typeof MediaRecorder.isTypeSupported !== "function") return null;
  for (const candidate of PREFERRED_MIME_TYPES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

/**
 * Voice-note recorder built on MediaRecorder. `start()` requests microphone
 * access and begins recording; `stop()` finishes and delivers a validated
 * audio File + measured duration through `onComplete`; `cancel()` discards the
 * recording. Recording auto-stops at CHAT_AUDIO_MAX_MS. Every failure path
 * releases the microphone and reports a localized error key. Safe to call from
 * a click handler; unmounting cancels and releases the stream.
 */
export function useVoiceRecorder({ onComplete, onError }: UseVoiceRecorderOptions) {
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);

  const onCompleteRef = useRef(onComplete);
  const onErrorRef = useRef(onError);
  onCompleteRef.current = onComplete;
  onErrorRef.current = onError;

  const mountedRef = useRef(true);
  const recordingRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const discardRef = useRef(false);
  const stoppingRef = useRef(false);
  const mimeRef = useRef("audio/webm");
  const intervalRef = useRef<number | null>(null);
  const maxTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (maxTimerRef.current !== null) {
      window.clearTimeout(maxTimerRef.current);
      maxTimerRef.current = null;
    }
  }, []);

  const releaseStream = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
    }
  }, []);

  const start = useCallback(async () => {
    if (recordingRef.current || recorderRef.current) return;

    if (
      typeof window === "undefined" ||
      typeof MediaRecorder === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      onErrorRef.current("chat.errorVoice");
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false,
      });
    } catch (error) {
      const name = (error as { name?: string } | null)?.name;
      onErrorRef.current(
        name === "NotAllowedError" || name === "SecurityError"
          ? "chat.errorMicPermission"
          : name === "NotFoundError" || name === "NotSupportedError"
            ? "chat.errorVoice"
            : "chat.errorRecording",
      );
      return;
    }

    if (!mountedRef.current || recordingRef.current || recorderRef.current) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }

    const preferred = pickRecorderMime();
    let recorder: MediaRecorder;
    try {
      recorder = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream);
    } catch {
      try {
        recorder = new MediaRecorder(stream);
      } catch {
        for (const track of stream.getTracks()) track.stop();
        onErrorRef.current("chat.errorRecording");
        return;
      }
    }

    const resolvedMime = baseMime(recorder.mimeType || preferred || "audio/webm") || "audio/webm";
    streamRef.current = stream;
    recorderRef.current = recorder;
    chunksRef.current = [];
    discardRef.current = false;
    stoppingRef.current = false;
    mimeRef.current = resolvedMime;
    startedAtRef.current = Date.now();

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
    };

    recorder.onerror = () => {
      clearTimers();
      discardRef.current = true;
      recorderRef.current = null;
      releaseStream();
      recordingRef.current = false;
      if (!mountedRef.current) return;
      setRecording(false);
      setElapsedMs(0);
      onErrorRef.current("chat.errorRecording");
    };

    recorder.onstop = () => {
      clearTimers();
      const durationMs = Math.min(
        CHAT_AUDIO_MAX_MS,
        Math.max(0, Date.now() - startedAtRef.current),
      );
      const discard = discardRef.current;
      const mime = mimeRef.current;
      const chunks = chunksRef.current;
      chunksRef.current = [];

      recorderRef.current = null;
      releaseStream();
      recordingRef.current = false;
      stoppingRef.current = false;
      discardRef.current = false;

      if (!mountedRef.current) return;
      setRecording(false);
      setElapsedMs(durationMs);

      if (discard) return;

      if (durationMs < CHAT_AUDIO_MIN_MS) {
        onErrorRef.current("chat.voiceTooShort");
        return;
      }

      const blob = new Blob(chunks, { type: mime });
      if (blob.size === 0) {
        onErrorRef.current("chat.errorRecording");
        return;
      }
      const validation = validateAudioBlob(blob, mime);
      if (!validation.ok) {
        onErrorRef.current(validation.errorKey);
        return;
      }

      const file = new File([blob], `voice-${Date.now()}.${extensionForMime(mime)}`, {
        type: mime,
      });
      onCompleteRef.current({ file, mime, durationMs });
    };

    try {
      recorder.start(250);
    } catch {
      recorderRef.current = null;
      releaseStream();
      onErrorRef.current("chat.errorRecording");
      return;
    }

    recordingRef.current = true;
    setRecording(true);
    setElapsedMs(0);

    intervalRef.current = window.setInterval(() => {
      if (!mountedRef.current) return;
      setElapsedMs(Math.min(CHAT_AUDIO_MAX_MS, Date.now() - startedAtRef.current));
    }, 200);

    maxTimerRef.current = window.setTimeout(() => {
      maxTimerRef.current = null;
      const active = recorderRef.current;
      if (active && active.state === "recording") active.stop();
    }, CHAT_AUDIO_MAX_MS);
  }, [clearTimers, releaseStream]);

  const stop = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder || stoppingRef.current || recorder.state !== "recording") return;
    stoppingRef.current = true;
    clearTimers();
    recordingRef.current = false;
    setRecording(false);
    setElapsedMs(Math.min(CHAT_AUDIO_MAX_MS, Date.now() - startedAtRef.current));
    try {
      recorder.stop();
    } catch {
      discardRef.current = true;
      recorderRef.current = null;
      releaseStream();
      stoppingRef.current = false;
      onErrorRef.current("chat.errorRecording");
    }
  }, [clearTimers, releaseStream]);

  const cancel = useCallback(() => {
    discardRef.current = true;
    clearTimers();
    recordingRef.current = false;
    if (mountedRef.current) {
      setRecording(false);
      setElapsedMs(0);
    }
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        recorderRef.current = null;
        releaseStream();
      }
    } else {
      recorderRef.current = null;
      releaseStream();
    }
  }, [clearTimers, releaseStream]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      discardRef.current = true;
      clearTimers();
      const recorder = recorderRef.current;
      recorderRef.current = null;
      recordingRef.current = false;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Cleanup is best-effort.
        }
      }
      releaseStream();
    };
  }, [clearTimers, releaseStream]);

  return { recording, elapsedMs, start, stop, cancel };
}
