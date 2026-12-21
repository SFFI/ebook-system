"use client";

import React, { useState } from "react";
import { getCoverGradient } from "@/lib/format";

interface CoverArtProps {
  title: string;
  author?: string;
  coverUrl?: string | null;
  seed?: string | number;
  className?: string;
  titleLines?: 1 | 2 | 3;
}

export function CoverArt({
  title,
  author,
  coverUrl,
  seed,
  className = "aspect-[3/4] w-full",
  titleLines = 2,
}: CoverArtProps) {
  const [failed, setFailed] = useState(false);
  const gradient = getCoverGradient(seed ?? title);

  if (coverUrl && !failed) {
    return (
      <div
        className={`relative min-w-0 overflow-hidden rounded-lg bg-slate-100 shadow-sm ${className}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={coverUrl}
          alt={title}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      </div>
    );
  }

  const titleClampClass =
    titleLines === 1
      ? "truncate"
      : titleLines === 3
        ? "line-clamp-3 break-all"
        : "line-clamp-2 break-all";

  return (
    <div
      className={`relative flex min-w-0 flex-col justify-between overflow-hidden rounded-lg bg-gradient-to-br ${gradient} px-3 pb-3 pt-9 text-white shadow-sm ${className}`}
    >
      <div className="absolute inset-y-0 left-0 w-2 bg-black/20" />
      <div className="w-full min-w-0 overflow-hidden pl-2">
        <div
          title={title}
          className={`font-serif text-sm font-bold leading-snug tracking-wide ${titleClampClass}`}
        >
          {title}
        </div>
      </div>
      <div className="w-full min-w-0 overflow-hidden pl-2">
        {author && (
          <p
            title={author}
            className="w-full truncate text-[11px] text-white/80"
          >
            {author}
          </p>
        )}
        <div className="mt-1 h-0.5 w-8 bg-white/40" />
      </div>
    </div>
  );
}
