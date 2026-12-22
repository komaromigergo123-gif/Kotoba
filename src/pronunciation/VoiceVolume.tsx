import { useId, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Volume2, VolumeX } from 'lucide-react';
import { RangeSlider } from '../components/RangeSlider';
import { useVoiceVolume, writeVolume } from './volume';

/** The place in the shell's top bar the slider appears in, beside the daily study indicator. */
export const VOICE_VOLUME_SLOT = 'voice-volume-slot';

/**
 * Voice volume at the top right of an exercise (v0.17.1, issue #23), outside the centered header
 * so it never competes with Save & exit, the title or Finish session. It only changes the
 * playback level: it never plays, requests or regenerates audio. Phones use Settings → Audio.
 */
export function VoiceVolume() {
  const volume = useVoiceVolume();
  const id = useId();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setSlot(document.getElementById(VOICE_VOLUME_SLOT)), []);
  if (!slot) return null;
  const Icon = volume ? Volume2 : VolumeX;
  return createPortal(
    <div className="voice-volume">
      <Icon size={18} aria-hidden="true" />
      <label htmlFor={id}>Voice volume</label>
      <RangeSlider
        id={id}
        min={0}
        max={100}
        step={5}
        value={volume}
        aria-valuetext={`${volume}%`}
        restoreFocus
        onValue={writeVolume}
      />
      <span className="voice-volume-value" aria-hidden="true">
        {volume}%
      </span>
    </div>,
    slot,
  );
}
