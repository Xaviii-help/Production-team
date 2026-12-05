import React from 'react';
import { AbsoluteFill, Audio, Sequence, staticFile, useVideoConfig } from 'remotion';
import { AnimatedCaptions } from './components/AnimatedCaptions';
import { KineticText } from './components/KineticText';
import { LowerThird } from './components/LowerThird';
import type { Beat, VideoProps } from './types';

const BeatCard: React.FC<{ beat: Beat; fg: string; accent: string }> = ({ beat, fg, accent }) => {
  const { height } = useVideoConfig();
  const v = beat.visual;
  const text = v.text || beat.caption || '';
  const big = height * (height > 1200 ? 0.058 : 0.085);
  const mid = height * (height > 1200 ? 0.042 : 0.06);
  if (v.type === 'kinetic') return <KineticText text={text.toUpperCase()} fontSize={big} color={fg} accent={v.accent || accent} />;
  if (v.type === 'title') return <KineticText text={text} fontSize={big} color={fg} accent={v.accent || accent} stagger={0} />;
  if (v.type === 'diagram') {
    const items = v.items?.length ? v.items : text.split(/\s*→\s*/);
    return (
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', flexDirection: 'column', gap: mid * 0.4 }}>
        {items.map((it, i) => (
          <React.Fragment key={i}>
            <Sequence from={i * 8} layout="none"><div style={{ background: `${v.accent || accent}33`, border: `3px solid ${v.accent || accent}`, color: fg, fontSize: mid, fontWeight: 800, padding: `${mid * 0.3}px ${mid * 0.6}px`, borderRadius: mid * 0.3 }}>{it}</div></Sequence>
            {i < items.length - 1 && <div style={{ color: v.accent || accent, fontSize: mid }}>↓</div>}
          </React.Fragment>
        ))}
      </AbsoluteFill>
    );
  }
  if (v.type === 'broll') {
    return (
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', padding: '8%' }}>
        <div style={{ border: '4px dashed #ffffff55', borderRadius: 24, padding: '8%', color: fg, fontSize: mid, fontWeight: 700, textAlign: 'center' }}>
          <div style={{ fontSize: mid * 0.45, color: '#adb5bd', marginBottom: mid * 0.4 }}>B-ROLL PLACEHOLDER</div>{beat.broll || text}
        </div>
      </AbsoluteFill>
    );
  }
  if (v.type === 'cta') return <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}><div style={{ background: v.accent || accent, color: '#fff', fontSize: mid, fontWeight: 900, padding: `${mid * 0.4}px ${mid * 0.8}px`, borderRadius: mid }}>{text}</div></AbsoluteFill>;
  return <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', padding: '8%' }}><div style={{ color: fg, fontSize: mid, fontWeight: 800, textAlign: 'center' }}>{text}</div></AbsoluteFill>;
};

export const Video: React.FC<VideoProps> = ({ edl, audio }) => {
  const { fps } = useVideoConfig();
  const fg = edl.palette?.fg || '#ffffff';
  const accent = edl.palette?.accent || '#ff4d4d';
  const f = (s: number) => Math.round(s * fps);
  return (
    <AbsoluteFill style={{ backgroundColor: edl.palette?.bg || '#0b1020', fontFamily: 'Inter, system-ui, sans-serif' }}>
      {edl.beats.map((b) => (
        <Sequence key={b.id} from={f(b.start)} durationInFrames={Math.max(1, f(b.end) - f(b.start))} name={`${b.id} ${b.role || ''}`}>
          <AbsoluteFill style={{ backgroundColor: b.visual.bg || 'transparent' }}>
            <BeatCard beat={b} fg={fg} accent={accent} />
            {b.caption && <AnimatedCaptions text={b.caption} emphasis={b.emphasis} accent={accent} />}
          </AbsoluteFill>
        </Sequence>
      ))}
      {(edl.lower_thirds || []).map((l, i) => (
        <Sequence key={`lt${i}`} from={f(l.start)} durationInFrames={Math.max(1, f(l.end) - f(l.start))}>
          <LowerThird title={l.title} subtitle={l.subtitle} accent={accent} />
        </Sequence>
      ))}
      {audio && <Audio src={staticFile(audio)} />}
    </AbsoluteFill>
  );
};
