import React from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';

/** Word-by-word captions: each word pops in on its share of the beat, the current word is highlighted (karaoke style).
 *  Placed in the Shorts-safe band (bottom ~25% is covered by the YouTube UI). */
export const AnimatedCaptions: React.FC<{ text: string; emphasis?: string; accent: string }> = ({ text, emphasis, accent }) => {
  const frame = useCurrentFrame();
  const { durationInFrames, height, width } = useVideoConfig();
  const words = text.split(/\s+/).filter(Boolean);
  const per = (durationInFrames * 0.85) / Math.max(1, words.length);
  const short = height > width;
  const size = height * (short ? 0.034 : 0.045);
  return (
    <AbsoluteFill style={{ justifyContent: 'flex-start', alignItems: 'center', top: `${short ? 64 : 78}%`, padding: '0 6%' }}>
      <div style={{ background: 'rgba(0,0,0,.55)', borderRadius: size * 0.3, padding: `${size * 0.25}px ${size * 0.45}px`, maxWidth: '88%', textAlign: 'center' }}>
        {words.map((w, i) => {
          const start = i * per;
          const shown = interpolate(frame, [start, start + 4], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
          const active = frame >= start && frame < start + per;
          const hot = active || (emphasis && w.toLowerCase().includes(emphasis.toLowerCase()));
          return (
            <span key={i} style={{ display: 'inline-block', margin: `0 ${size * 0.14}px`, fontSize: size, fontWeight: 800, color: hot ? accent : '#fff',
              opacity: shown, transform: `scale(${active ? 1.08 : 1}) translateY(${(1 - shown) * 10}px)` }}>{w}</span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
