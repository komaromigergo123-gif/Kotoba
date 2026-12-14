import { useId } from 'react';
import { RangeSlider } from '../components/RangeSlider';
import { useVoiceVolume, writeVolume } from './volume';

/**
 * Voice audio volume slider beneath the daily study indicator (v0.14.8). It only changes the
 * playback level: it never plays, requests or regenerates audio.
 */
export function VoiceVolume() {
  const volume = useVoiceVolume();
  const id = useId();
  return (
    <div className="voice-volume">
      <label htmlFor={id}>Voice audio</label>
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
    </div>
  );
}
