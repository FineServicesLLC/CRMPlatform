/**
 * A before and after of the same floor, side by side. Real job photos are
 * rarely taken from the exact same spot, so they sit next to each other
 * rather than one over the other, which would show the mismatch.
 */
export function Compare({ before, after, label }: { before: string; after: string; label: string }) {
  return (
    <figure className="overflow-hidden rounded-2xl bg-neutral-900 ring-1 ring-white/10">
      <div className="grid grid-cols-2 gap-0.5 bg-neutral-800">
        {[
          { src: before, word: "Before" },
          { src: after, word: "After" },
        ].map((photo) => (
          <div key={photo.word} className="relative aspect-[3/4]">
            {/* eslint-disable-next-line @next/next/no-img-element -- the owner's own photo link, any host */}
            <img
              src={photo.src}
              alt={label ? `${photo.word}: ${label}` : photo.word}
              loading="lazy"
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover"
            />
            <span
              className={`absolute left-2 top-2 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider ${
                photo.word === "After" ? "bg-white text-black" : "bg-black/75 text-white"
              }`}
            >
              {photo.word}
            </span>
          </div>
        ))}
      </div>
      {label ? <figcaption className="px-4 py-3 text-sm font-semibold text-white/85">{label}</figcaption> : null}
    </figure>
  );
}
