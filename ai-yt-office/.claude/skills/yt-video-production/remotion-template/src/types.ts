// Mirrors .claude/skills/yt-script-and-package/reference/edl-schema.md
export type Visual = { type: 'title' | 'kinetic' | 'caption' | 'broll' | 'diagram' | 'cta'; text?: string; bg?: string; accent?: string; items?: string[] };
export type Beat = { id: string; start: number; end: number; role?: string; vo?: string; caption?: string; emphasis?: string; visual: Visual; broll?: string };
export type LowerThirdSpec = { start: number; end: number; title: string; subtitle?: string };
export type Edl = {
  title?: string; width: number; height: number; fps: number;
  palette?: { bg?: string; fg?: string; accent?: string };
  beats: Beat[]; lower_thirds?: LowerThirdSpec[];
};
export type VideoProps = { edl: Edl; audio?: string };
