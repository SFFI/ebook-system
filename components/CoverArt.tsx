"use client";

import React, { useState } from "react";
import { getCoverGradient } from "@/lib/format";

interface CoverArtProps {
  title: string;
  author?: string;
  coverUrl?: string | null;
  seed?: string | number;
  className?: string;
}

export function CoverArt({
  title,
  author,
  coverUrl,
  seed,
  className = "aspect-[3/4] w-full",
}: CoverArtProps) {
  const [failed, setFailed] = useState(false);
  const gradient = getCoverGradient(seed ?? title);

  if (coverUrl && !failed) {
    return (
      <div className={`relative overflow-hidden rounded-lg bg-slate-100 shadow-sm ${className}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={coverUrl}
          alt={title}
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      </div>
    );
  }

  return (
    <div
      className={`relative flex flex-col justify-between overflow-hidden rounded-lg bg-gradient-to-br ${gradient} px-3 pb-3 pt-9 text-white shadow-sm ${className}`}
    >
      <div className="absolute inset-y-0 left-0 w-2 bg-black/20" />
      <div className="pl-2">
        <div className="line-clamp-3 font-serif text-sm font-bold leading-snug tracking-wide">
          {title}
        </div>
      </div>
      <div className="pl-2">
        {author && (
          <p className="line-clamp-1 text-[11px] text-white/80">{author}</p>
        )}
        <div className="mt-1 h-0.5 w-8 bg-white/40" />
      </div>
    </div>
  );
}
