/** Self-contained caption styling. No external design tokens or network fonts. */
export type CaptionBranding = {
  textColor: string;
  backgroundColor: string;
  highlightColor: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  paddingX: number;
  paddingY: number;
  borderRadius: number;
};

export const defaultBranding: Readonly<CaptionBranding> = {
  textColor: "#FFFFFF",
  backgroundColor: "#171717",
  highlightColor: "#52525B",
  fontFamily: '"Public Sans", sans-serif',
  fontSize: 64,
  fontWeight: 600,
  paddingX: 24,
  paddingY: 16,
  borderRadius: 12,
};

/** Accept partial overrides; older saved presets inherit the neutral defaults. */
export function parseBranding(value: unknown): CaptionBranding {
  if (
    value !== undefined &&
    (value === null || typeof value !== "object" || Array.isArray(value))
  )
    throw new Error("Invalid video preset branding");
  if (
    value &&
    Object.keys(value).some((key) => !Object.hasOwn(defaultBranding, key))
  )
    throw new Error("Unsupported video preset branding setting");
  const branding = { ...defaultBranding, ...value } as CaptionBranding;
  const color = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i;
  if (
    ![branding.textColor, branding.backgroundColor, branding.highlightColor].every(
      (value) => typeof value === "string" && color.test(value),
    ) ||
    typeof branding.fontFamily !== "string" ||
    !/^[a-z0-9 ,"'_-]{1,160}$/i.test(branding.fontFamily) ||
    !/[a-z]/i.test(branding.fontFamily) ||
    !Number.isFinite(branding.fontSize) ||
    branding.fontSize < 16 ||
    branding.fontSize > 120 ||
    !Number.isInteger(branding.fontWeight) ||
    branding.fontWeight < 100 ||
    branding.fontWeight > 900 ||
    branding.fontWeight % 100 !== 0 ||
    ![branding.paddingX, branding.paddingY, branding.borderRadius].every(
      (value) => Number.isFinite(value) && value >= 0 && value <= 120,
    )
  )
    throw new Error("Invalid video preset branding");
  return branding;
}
