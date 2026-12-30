/**
 * Optional answer sounds (v0.18.0): one short, quiet tone made on the device, higher for a correct
 * answer and lower for a missed one. Off unless chosen; feedback is always written too. Callers
 * never use it where the outcome is not shown, such as exams.
 */
let context: AudioContext | undefined;
export function answerSound(correct: boolean) {
  try {
    context ??= new AudioContext();
    if (context.state === 'suspended') void context.resume().catch(() => undefined);
    const start = context.currentTime;
    const tone = context.createOscillator();
    const level = context.createGain();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(correct ? 660 : 247, start);
    if (correct) tone.frequency.setValueAtTime(880, start + 0.06);
    level.gain.setValueAtTime(0.0001, start);
    level.gain.exponentialRampToValueAtTime(0.05, start + 0.012);
    level.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
    tone.connect(level).connect(context.destination);
    tone.start(start);
    tone.stop(start + 0.18);
  } catch {
    // A device without Web Audio is only silent.
  }
}
