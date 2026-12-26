import logoAsset from "./assets/arrowzs-logo.svg?url";

type Props = {
  /** header = app bar; hero = larger empty states / emphasis */
  variant?: "header" | "hero";
  alt?: string;
};

const ASPECT_FULL = 690 / 270;

/**
 * Responsive height via clamp so the mark scales up on narrow viewports.
 * Vite emits a hashed URL; SVG renders crisply at any size.
 */
export function ArrowzsLogo({ variant = "header", alt = "Arrowzs" }: Props) {
  const heightClamp =
    variant === "hero"
      ? "clamp(56px, 26vw, 92px)"
      : "clamp(52px, 19vw, 76px)";

  return (
    <img
      src={logoAsset}
      alt={alt}
      decoding="async"
      fetchPriority="high"
      style={{
        display: "block",
        flexShrink: 0,
        height: heightClamp,
        width: "auto",
        maxWidth: "min(100%, calc(100vw - 88px))",
        aspectRatio: `${ASPECT_FULL} / 1`,
        objectFit: "contain",
        objectPosition: "left center",
        background: "transparent",
        border: "none",
        outline: "none",
        filter:
          "drop-shadow(0 2px 10px rgba(0,0,0,0.45)) drop-shadow(0 0 20px rgba(124,58,237,0.35)) drop-shadow(0 0 28px rgba(34,211,238,0.12))",
      }}
    />
  );
}
