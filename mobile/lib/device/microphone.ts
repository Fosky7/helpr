import { AudioModule, RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync } from "expo-audio";

export type RecordingStart = { ok: true } | { ok: false; reason: "denied" | "busy" | "unavailable" };
export type RecordingResult =
  | { ok: true; uri: string; durationMs: number; mimeType: "audio/mp4" }
  | { ok: false; reason: "not-recording" | "unavailable" };

type Recorder = InstanceType<typeof AudioModule.AudioRecorder>;
let recorder: Recorder | null = null;

/** Starts recording sound from the microphone. Asks for permission the first time. */
export async function startRecording(): Promise<RecordingStart> {
  if (recorder) return { ok: false, reason: "busy" };
  const permission = await requestRecordingPermissionsAsync();
  if (!permission.granted) return { ok: false, reason: "denied" };
  try {
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    const next = new AudioModule.AudioRecorder(RecordingPresets.HIGH_QUALITY);
    await next.prepareToRecordAsync();
    next.record();
    recorder = next;
    return { ok: true };
  } catch {
    recorder = null;
    return { ok: false, reason: "unavailable" };
  }
}

/** Whether a recording is running, and how long it has run. */
export function recordingStatus(): { recording: boolean; durationMs: number } {
  if (!recorder) return { recording: false, durationMs: 0 };
  const status = recorder.getStatus();
  return { recording: status.isRecording, durationMs: Math.round(status.durationMillis) };
}

/** Stops the recording and returns its sound file (an .m4a kept on the phone). */
export async function stopRecording(): Promise<RecordingResult> {
  const current = recorder;
  if (!current) return { ok: false, reason: "not-recording" };
  recorder = null;
  try {
    const durationMs = Math.round(current.getStatus().durationMillis);
    await current.stop();
    const uri = current.uri;
    await setAudioModeAsync({ allowsRecording: false });
    current.release();
    if (!uri) return { ok: false, reason: "unavailable" };
    return { ok: true, uri, durationMs, mimeType: "audio/mp4" };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

/** Stops and throws the recording away, for example when the screen is left. */
export async function cancelRecording(): Promise<void> {
  const current = recorder;
  recorder = null;
  if (!current) return;
  try { await current.stop(); current.release(); await setAudioModeAsync({ allowsRecording: false }); } catch { /* nothing was kept */ }
}

/** The recording's bytes, ready to upload to the shared backend's storage. */
export async function recordingBytes(uri: string): Promise<ArrayBuffer> {
  const response = await fetch(uri);
  return response.arrayBuffer();
}
