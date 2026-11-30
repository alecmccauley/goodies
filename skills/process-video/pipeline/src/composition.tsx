import "@fontsource/public-sans/latin-100.css";
import "@fontsource/public-sans/latin-200.css";
import "@fontsource/public-sans/latin-300.css";
import "@fontsource/public-sans/latin-400.css";
import "@fontsource/public-sans/latin-500.css";
import "@fontsource/public-sans/latin-600.css";
import "@fontsource/public-sans/latin-700.css";
import "@fontsource/public-sans/latin-800.css";
import "@fontsource/public-sans/latin-900.css";
import {
  AbsoluteFill,
  Composition,
  OffthreadVideo,
  registerRoot,
  staticFile,
  useCurrentFrame,
} from "remotion";
import standardPreset from "../presets/standard.json" with { type: "json" };
import { type CaptionBranding, defaultBranding } from "./branding.js";
import type { Word } from "./core.js";
import { activeCaption, fps, height, width, wordActive } from "./core.js";

import type { Box } from "./privacy.js";

/** Clip frames and caption groups on the source timeline. */
export type ClipProps = {
  startFrame: number;
  frames: number;
  groups: Word[][];
  captionTopPercent?: number;
  branding?: CaptionBranding;
  blur?: { id: number; start: number; boxes: Box[] }[];
};

function Clip({
  startFrame,
  groups,
  blur = [],
  captionTopPercent = standardPreset.captions.topPercent,
  branding = defaultBranding,
}: ClipProps) {
  const frame = useCurrentFrame() + startFrame;
  const group = activeCaption(groups, frame);
  return (
    <AbsoluteFill>
      <OffthreadVideo src={staticFile("source.mov")} trimBefore={startFrame} />
      <AbsoluteFill id="privacy-blur-layer">
        {blur.map(({ id, start, boxes }) => {
          const box = boxes[frame - start];
          if (!box) return null;
          const [left, top, right, bottom] = box;
          return (
            <div
              key={id}
              style={{
                position: "absolute",
                left,
                top,
                width: right - left,
                height: bottom - top,
                backdropFilter: "blur(48px) brightness(0.65)",
              }}
            />
          );
        })}
      </AbsoluteFill>
      {group && (
        <div
          style={{
            position: "absolute",
            left: "8%",
            right: "18%",
            top: `${captionTopPercent}%`,
            textAlign: "center",
            overflowWrap: "anywhere",
            color: branding.textColor,
            background: branding.backgroundColor,
            padding: `${branding.paddingY}px ${branding.paddingX}px`,
            borderRadius: branding.borderRadius,
            fontFamily: branding.fontFamily,
            fontWeight: branding.fontWeight,
            fontSize: branding.fontSize,
            lineHeight: 1.3,
          }}
        >
          {group.map((word) => (
            <span
              key={`${word.start}-${word.end}-${word.word}`}
              style={{
                background: wordActive(word, frame)
                  ? branding.highlightColor
                  : undefined,
              }}
            >
              {word.word}{" "}
            </span>
          ))}
        </div>
      )}
    </AbsoluteFill>
  );
}

registerRoot(() => (
  <Composition
    id="CaptionedClip"
    component={Clip}
    width={width}
    height={height}
    fps={fps}
    durationInFrames={1}
    defaultProps={{ startFrame: 0, frames: 1, groups: [] } as ClipProps}
    calculateMetadata={({ props }) => ({ durationInFrames: props.frames })}
  />
));
