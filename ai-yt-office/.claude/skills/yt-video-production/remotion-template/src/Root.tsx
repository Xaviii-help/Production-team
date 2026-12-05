import React from 'react';
import { CalculateMetadataFunction, Composition } from 'remotion';
import { Video } from './Video';
import type { VideoProps } from './types';

// Duration, size and fps come from the EDL passed with --props=../edl-props.json ({ "edl": <edl.json> }).
const calculateMetadata: CalculateMetadataFunction<VideoProps> = ({ props }) => {
  const { edl } = props;
  const end = edl.beats.length ? edl.beats[edl.beats.length - 1].end : 1;
  return { durationInFrames: Math.max(1, Math.ceil(end * edl.fps)), width: edl.width, height: edl.height, fps: edl.fps, defaultCodec: 'h264', defaultPixelFormat: 'yuv420p' };
};

const sample: VideoProps = {
  edl: {
    width: 1080, height: 1920, fps: 30,
    beats: [
      { id: 'b01', start: 0, end: 3, role: 'hook', caption: 'Your browser → your GPU', visual: { type: 'kinetic', text: 'Direct GPU access' } },
      { id: 'b02', start: 3, end: 6, caption: 'Record, then submit', visual: { type: 'diagram', items: ['encoder', 'command buffer', 'queue'] } },
    ],
    lower_thirds: [{ start: 3.2, end: 5.8, title: 'WebGPU', subtitle: 'W3C standard' }],
  },
};

export const RemotionRoot: React.FC = () => (
  <Composition id="Main" component={Video} durationInFrames={180} fps={30} width={1080} height={1920} defaultProps={sample} calculateMetadata={calculateMetadata} />
);
