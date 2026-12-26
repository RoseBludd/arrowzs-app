/** Form variables and stances shared by the Log tab and the kiosk. */
export const VARS = [
  { id: "stance", label: "Stance", icon: "⚖️", tip: "Feet position & weight distribution" },
  { id: "grip", label: "Grip", icon: "✋", tip: "Low wrist, relaxed — no death grip" },
  { id: "anchor", label: "Anchor", icon: "📍", tip: "Same contact point every shot" },
  { id: "alignment", label: "Alignment", icon: "🎯", tip: "Shoulder down, elbow rotated out" },
  { id: "aim", label: "Aim", icon: "👁️", tip: "Focus on pin, 3–5 sec hold max" },
  { id: "release", label: "Release", icon: "⚡", tip: "Surprise release, bow arm stays up" },
] as const;

export const STANCE_OPTIONS = [
  {
    id: "parallel",
    label: "Traditional / Parallel",
    icon: "🧍",
    tip: "Feet parallel, square to the target — classic form",
  },
  {
    id: "open",
    label: "Open Stance",
    icon: "🚶",
    tip: "One foot forward, trail foot open",
  },
  {
    id: "funky",
    label: "Funky Stance",
    icon: "🌀",
    tip: "Open stance, bow tilted — right in front of the eye",
  },
] as const;
export type StanceId = (typeof STANCE_OPTIONS)[number]["id"];
