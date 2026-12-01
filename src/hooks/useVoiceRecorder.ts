import { useCallback, useEffect, useRef, useState } from 'react';
import { EncodedAudioFile, encodeAudioBlobForAi } from '../lib/mediaFiles';

export interface VoiceRecorderState {
  recording: boolean;
  elapsedSeconds: number;
  error: string | null;
  supported: boolean;
  startRecording: () => Promise<void>;
  stopRecording: () => void;
  clearError: () => void;
}

/**
 * Reusable browser microphone recorder hook built on MediaRecorder.
 * Automatically releases microphone tracks and invokes onRecorded with Base64 audio.
 */
export function useVoiceRecorder(
  onRecorded: (audio: EncodedAudioFile) => Promise<void> | void,
): VoiceRecorderState {
  const [recording, setRecording] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const onRecordedRef = useRef(onRecorded);
  onRecordedRef.current = onRecorded;

  const supported =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';

  const cleanup = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setRecording(false);
  }, []);

  useEffect(() => {
    return () => {
      cleanup();
    };
  }, [cleanup]);

  const stopRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      cleanup();
    }
  }, [cleanup]);

  const startRecording = useCallback(async () => {
    setError(null);
    if (!supported) {
      setError('当前浏览器不支持麦克风录音，可点击旁边按钮上传音频文件。');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg',
      ];
      const chosenType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t));
      const recorder = chosenType
        ? new MediaRecorder(stream, { mimeType: chosenType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) {
          chunksRef.current.push(evt.data);
        }
      };

      recorder.onstop = async () => {
        const mime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        chunksRef.current = [];
        cleanup();

        if (blob.size === 0) {
          setError('录音时间太短，未捕获到声音，请重试。');
          return;
        }
        try {
          const encoded = await encodeAudioBlobForAi(blob, 'voice-recording.webm');
          await onRecordedRef.current(encoded);
        } catch (err) {
          setError(err instanceof Error ? err.message : '音频处理失败，请重试。');
        }
      };

      recorder.onerror = () => {
        cleanup();
        setError('录音过程中出现异常，请检查麦克风权限后重试。');
      };

      recorder.start();
      setElapsedSeconds(0);
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((prev) => {
          if (prev >= 59) {
            stopRecording();
            return 60;
          }
          return prev + 1;
        });
      }, 1000);
    } catch {
      cleanup();
      setError('无法访问麦克风，请允许浏览器麦克风权限，或改用上传音频文件。');
    }
  }, [supported, cleanup, stopRecording]);

  return {
    recording,
    elapsedSeconds,
    error,
    supported,
    startRecording,
    stopRecording,
    clearError: () => setError(null),
  };
}
