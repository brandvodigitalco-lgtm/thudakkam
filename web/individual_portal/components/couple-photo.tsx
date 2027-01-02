/* Stock photos of real couples, all taken in Kerala (sources: documentation/PHOTO_CREDITS.md). They
 * dress up sign-in, sign-up, the member home and empty pages. They are illustrations, not members:
 * keep them away from profiles, match lists and success stories, where people could take them for
 * real ones. Hidden from screen readers for the same reason. */

export type CoupleName = "waves" | "shore" | "cliff" | "proposal" | "boat" | "lane" | "veil";

/** Where each photo is cropped, so a wide banner keeps both faces. In "veil" the faces fill the
 * frame: use it only uncropped, in EmptyPhoto. */
const POSITION: Record<CoupleName, string> = {
  waves: "60% 8%",
  shore: "50% 30%",
  cliff: "55% 5%",
  proposal: "60% 20%",
  boat: "50% 45%",
  lane: "55% 20%",
  veil: "50% 50%",
};

/** `sizes` is how wide the photo is drawn, so phones fetch the small file. */
export function CouplePhoto({ name, sizes, className = "" }: { name: CoupleName; sizes: string; className?: string }) {
  const src = (width: number) => `/images/${name}-couple-${width}.webp`;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src(800)}
      srcSet={[480, 800, 1200].map((w) => `${src(w)} ${w}w`).join(", ")}
      sizes={sizes}
      width={1200}
      height={900}
      alt=""
      loading="lazy"
      decoding="async"
      style={{ objectPosition: POSITION[name] }}
      className={`object-cover ${className}`}
    />
  );
}

/** The photo above the words on a page with nothing to list yet. */
export function EmptyPhoto({ name }: { name: CoupleName }) {
  return <CouplePhoto name={name} sizes="(min-width: 640px) 384px, 90vw" className="mx-auto mb-5 aspect-[4/3] h-auto w-full max-w-sm rounded-2xl" />;
}
