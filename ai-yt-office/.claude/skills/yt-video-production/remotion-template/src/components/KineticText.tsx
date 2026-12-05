import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

/** Kinetic typography: words spring up one after another, then the block drifts so the frame never sits still. */
export const KineticText: React.FC<{ text: string; fontSize: number; color: string; accent: string; stagger?: number }> = ({ text, fontSize, color, accent, stagger = 4 }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const words = text.split(/\s+/).filter(Boolean);
  const drift = interpolate(frame, [0, durationInFrames], [0, -fontSize * 0.6], { extrapolateRight: 'clamp' });
  const underline = spring({ frame: frame - words.length * stagger - 6, fps, config: { damping: 200 } });
  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', padding: '0 7%', transform: `translateY(${drift}px)` }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: `0 ${fontSize * 0.3}px` }}>
        {words.map((w, i) => {
          const s = spring({ frame: frame - i * stagger, fps, config: { damping: 12, stiffness: 160 } });
          return (
            <span key={i} style={{ display: 'inline-block', color, fontSize, fontWeight: 900, lineHeight: 1.1, textShadow: '0 6px 24px rgba(0,0,0,.5)',
              opacity: s, transform: `translateY(${(1 - s) * fontSize}px) scale(${0.85 + 0.15 * s})` }}>{w}</span>
          );
        })}
      </div>
      <div style={{ height: fontSize * 0.09, width: `${underline * 50}%`, background: accent, marginTop: fontSize * 0.35, borderRadius: 99 }} />
    </AbsoluteFill>
  );
};
