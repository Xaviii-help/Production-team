import React from 'react';
import { AbsoluteFill, spring, useCurrentFrame, useVideoConfig } from 'remotion';

/** Lower-third: springs in from the left, slides out over the last 10 frames. Shorts: top band (clear of captions). */
export const LowerThird: React.FC<{ title: string; subtitle?: string; accent: string }> = ({ title, subtitle, accent }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames, height, width } = useVideoConfig();
  const short = height > width;
  const inn = spring({ frame, fps, config: { damping: 18 } });
  const out = spring({ frame: frame - (durationInFrames - 10), fps, config: { damping: 200 } });
  const x = (1 - inn) * -width * 0.6 + out * -width * 0.6;
  const size = height * (short ? 0.034 : 0.05);
  return (
    <AbsoluteFill style={{ top: short ? '15%' : '68%', left: 0, height: 'auto' }}>
      <div style={{ transform: `translateX(${x}px)`, display: 'inline-flex', flexDirection: 'column', background: 'rgba(0,0,0,.72)',
        borderLeft: `${size * 0.25}px solid ${accent}`, padding: `${size * 0.35}px ${size * 0.8}px`, alignSelf: 'flex-start' }}>
        <span style={{ color: '#fff', fontWeight: 900, fontSize: size }}>{title}</span>
        {subtitle && <span style={{ color: '#ced4da', fontWeight: 600, fontSize: size * 0.6 }}>{subtitle}</span>}
      </div>
    </AbsoluteFill>
  );
};
