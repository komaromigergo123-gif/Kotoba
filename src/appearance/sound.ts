/**
 * Optional answer sounds (v0.18.0): one short, quiet tone made on the device, higher for a correct
 * answer and lower for a missed one. Off unless chosen; feedback is always written too. Callers
 * never use it where the outcome is not shown, such as exams.
 */
let context: AudioContext | undefined;
let timeout: ReturnType<typeof setTimeout> | undefined;
export function stopAnswerSound() {
  const active = context;
  context = undefined;
  clearTimeout(timeout);
  if (active && active.state !== 'closed') void active.close().catch(() => undefined);
}

export function answerSound(correct: boolean) {
  if (typeof document !== 'undefined' && document.hidden) return;
  stopAnswerSound();
  try {
    const current = (context = new AudioContext());
    const finish = () => {
      if (context === current) stopAnswerSound();
    };
    // A denied resume may never settle or deliver ended.
    timeout = setTimeout(finish, 1000);
    if (current.state === 'suspended') void current.resume().catch(finish);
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
    tone.onended = finish;
    tone.start(start);
    tone.stop(start + 0.18);
  } catch {
    stopAnswerSound();
    // A device without Web Audio is only silent.
  }
}
